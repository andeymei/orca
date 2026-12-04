import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { PLUGIN_TERMINAL_READ_MAX_LINES } from '../../../../shared/plugins/workers/plugin-host-api-workspace-methods'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { agentPromptRidesLaunchCommand } from '../../../../shared/agent-launch/startup/tui-agent-startup'
import { isAgentLaunchPromptReceipt } from '../../../../shared/agent-launch/contracts/agent-launch-intent'
import {
  bind,
  type BoundPluginHostMethod,
  type PluginHostMethodContext
} from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import { claimPluginReplacedActionRun } from '../../commands/plugin-command-replacement-deadline'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  pluginHostEffect as effect,
  pluginHostRenderer as renderer,
  pluginHostRpc as rpc,
  pluginWorkspaceSelector as workspaceSelector
} from './plugin-host-runtime-call'
import { listPluginProjects, listPluginWorkspaces } from './plugin-host-workspace-list'
import {
  pairedEnvironmentOf,
  pairedRuntimeCall,
  type PluginPairedHosts
} from './plugin-host-paired-hosts'
import { recordPluginOpenedTerminal } from './plugin-opened-terminals'

const api = PLUGIN_HOST_API
const DEFAULT_READ_LINES = 200

// The parts of each runtime answer a host method reads; anything else is dropped.
const folderUpdateAnswer = lazyZodSchema(() =>
  z.object({
    folderWorkspace: z.object({ name: z.string() }).nullable()
  })
)
const worktreeSetAnswer = lazyZodSchema(() =>
  z.object({ worktree: z.object({ displayName: z.string() }) })
)
const terminalCreateAnswer = lazyZodSchema(() =>
  z.object({ terminal: z.object({ handle: z.string() }) })
)
const terminalReadAnswer = lazyZodSchema(() =>
  z.object({
    terminal: z.object({
      tail: z.array(z.string()),
      truncated: z.boolean().optional(),
      limited: z.boolean().optional()
    })
  })
)
const agentLaunchAnswer = lazyZodSchema(() =>
  z.object({
    outcome: z.object({ kind: z.literal('terminal'), handle: z.string() }),
    prompt: z.object({ outcome: z.string() }).optional()
  })
)

function failureDetail(error: unknown): string {
  if (error instanceof PluginHostCallError) {
    return error.detail ?? error.message
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * The prompt a launch hands over in the same call, when the agent takes it on its launch command.
 *
 * The runtime then gives it to the agent as the agent starts, which is the one delivery every
 * host can make: a Windows server cannot prove an agent in front of its shell, so a prompt
 * pasted into a running agent never arrives there.
 */
function launchPromptFor(
  agent: string,
  prompt: string | undefined
): { text: string; delivery: 'submit' } | undefined {
  if (prompt === undefined || !isTuiAgent(agent) || !agentPromptRidesLaunchCommand(agent)) {
    return undefined
  }
  return { text: prompt, delivery: 'submit' }
}

/**
 * What became of the prompt of a launch.
 *
 * Read apart from the answer the terminal comes in: an outcome this build does not know must
 * not turn a launch that started into a failed call.
 */
type PromptFate = 'reached' | 'not-reached' | 'unknown'

function promptFateOf(answer: unknown): PromptFate {
  const parsed = z.object({ prompt: z.unknown().optional() }).safeParse(answer)
  const prompt = parsed.success ? parsed.data.prompt : undefined
  if (!isAgentLaunchPromptReceipt(prompt)) {
    // A host that answers without a receipt took the prompt or dropped it; it did not say.
    return 'unknown'
  }
  return prompt.outcome === 'handed-to-terminal' || prompt.outcome === 'journaled'
    ? 'reached'
    : prompt.outcome === 'not-delivered'
      ? 'not-reached'
      : 'unknown'
}

/**
 * Say what became of a prompt, when the launch did not carry it through.
 *
 * A host that answers without a receipt may have taken the prompt or dropped it; either way the
 * plugin is told, because a silent drop reads as a delivered task.
 */
function logPromptFate(ctx: PluginHostMethodContext, fate: PromptFate, terminalId: string): void {
  if (fate === 'reached') {
    return
  }
  ctx.scope.log?.(
    fate === 'not-reached'
      ? `agent.launch: the prompt did not reach ${terminalId}`
      : `agent.launch: the host did not confirm the prompt for ${terminalId}`
  )
}

/**
 * The server that owns a workspace, when it is not this machine.
 *
 * A plugin may name a workspace on a paired server — `workspace.list` promises every host — and
 * the work there belongs to that server: an agent launched for it has to run there, in that
 * server's own workspace. This desktop cannot spawn there, but that server's runtime can, and the
 * desktop reaches it over the paired runtime socket.
 */
async function workspaceOwner(
  ctx: PluginHostMethodContext,
  workspaceId: string
): Promise<{ environmentId: string; pairedHosts: PluginPairedHosts } | null> {
  const pairedHosts = ctx.services.pairedHosts?.() ?? null
  if (!pairedHosts) {
    return null
  }
  const environmentId = await pairedEnvironmentOf(pairedHosts, workspaceId)
  return environmentId === null ? null : { environmentId, pairedHosts }
}

/** A runtime call on the server that owns the workspace; the plugin's approval still gates it. */
async function pairedEffect(
  ctx: PluginHostMethodContext,
  owner: { environmentId: string; pairedHosts: PluginPairedHosts },
  method: string,
  params: unknown
): Promise<unknown> {
  ctx.scope.assertActive()
  return pairedRuntimeCall(owner.pairedHosts, owner.environmentId, method, params)
}

export const PLUGIN_WORKSPACE_ACTION_HANDLERS = {
  'workspace.list': bind(api['workspace.list'], async (params, { services }) =>
    listPluginWorkspaces(
      rpc(services),
      params?.includeStatus === true,
      services.runtimeRpc ?? services,
      services.pairedHosts?.() ?? null
    )
  ),
  'project.list': bind(api['project.list'], async (_params, { services }) =>
    listPluginProjects(rpc(services), services.pairedHosts?.() ?? null)
  ),
  'workspace.open': bind(api['workspace.open'], async ({ workspaceId }, ctx) => {
    const scope = parseWorkspaceKey(workspaceId)
    if (scope?.type === 'folder') {
      // The runtime activates Git worktrees only; Orca's window shows a folder workspace.
      ctx.scope.assertActive()
      await renderer(ctx.services).openFolderWorkspace(scope.folderWorkspaceId)
      return { opened: true as const }
    }
    await effect(ctx, 'worktree.activate', { worktree: workspaceSelector(workspaceId) })
    return { opened: true as const }
  }),
  'workspace.rename': bind(api['workspace.rename'], async ({ workspaceId, name }, ctx) => {
    const trimmed = name.trim()
    const scope = parseWorkspaceKey(workspaceId)
    // The same update as a rename in the sidebar: the name is pinned and a pending
    // automatic (first agent message) rename is cancelled, so neither replaces it later.
    const renamed =
      scope?.type === 'folder'
        ? folderUpdateAnswer.parse(
            await effect(ctx, 'folderWorkspace.update', {
              folderWorkspaceId: scope.folderWorkspaceId,
              // Twins on two hosts can share a folder id; refuse rather than rename both.
              requireUniqueId: true,
              updates: {
                name: trimmed,
                pendingFirstAgentMessageRename: false,
                firstAgentMessageRenameError: null
              }
            })
          ).folderWorkspace?.name
        : worktreeSetAnswer.parse(
            await effect(ctx, 'worktree.set', {
              worktree: workspaceSelector(workspaceId),
              displayName: trimmed
            })
          ).worktree.displayName
    if (renamed === undefined) {
      throw new PluginHostCallError('action_failed', 'no workspace has this id')
    }
    // Orca keeps the old name while the workspace is moving to or from WSL.
    if (renamed !== trimmed) {
      throw new PluginHostCallError('conflict', 'the workspace cannot be renamed right now')
    }
    return { name: trimmed }
  }),
  'terminal.create': bind(api['terminal.create'], async (params, ctx) => {
    const create = {
      worktree: workspaceSelector(params.workspaceId),
      ...(params.title ? { title: params.title } : {}),
      ...(params.command ? { command: params.command } : {}),
      // A mod works beside the person: the new terminal gets an inactive tab and never takes focus.
      presentation: 'background'
    }
    // A workspace on a paired server runs there: its terminal belongs to that server.
    const owner = await workspaceOwner(ctx, params.workspaceId)
    const answer =
      owner === null
        ? await effect(ctx, 'terminal.create', create)
        : await pairedEffect(ctx, owner, 'terminal.create', create)
    const terminalId = terminalCreateAnswer.parse(answer).terminal.handle
    // A plugin that lost approval, or a worker that cancelled, while the call ran gains no close
    // rights from it.
    ctx.scope.assertActive()
    if (!ctx.scope.signal?.aborted) {
      recordPluginOpenedTerminal(ctx.pluginId, terminalId)
    }
    return { terminalId }
  }),
  'terminal.read': bind(api['terminal.read'], async (params, { services, scope }) => {
    const limit = Math.min(params.maxLines ?? DEFAULT_READ_LINES, PLUGIN_TERMINAL_READ_MAX_LINES)
    const answer = await rpc(services)(
      'terminal.read',
      { terminal: params.terminalId, limit },
      scope.signal ? { signal: scope.signal } : {}
    )
    const { tail, truncated, limited } = terminalReadAnswer.parse(answer).terminal
    return {
      lines: tail.slice(-limit),
      // `limited`: the runtime itself kept only the newest lines.
      truncated: truncated === true || limited === true || tail.length > limit
    }
  }),
  'agent.launch': bind(api['agent.launch'], async (params, ctx) => {
    const worktree = workspaceSelector(params.workspaceId)
    const prompt = params.prompt?.trim() ? params.prompt : undefined
    const launch = {
      target: { kind: 'existing' as const, worktree },
      agent: params.agent,
      // A terminal, so `terminal.read` and `terminal.sendText` reach the agent the call returns.
      surface: 'terminal' as const,
      // A mod works beside the person: never take their focus.
      presentation: 'background' as const,
      launchSource: 'plugin' as const
    }
    // A workspace on a paired server runs there: the agent belongs to that server, in that
    // server's own workspace.
    const owner = await workspaceOwner(ctx, params.workspaceId)
    if (owner !== null) {
      return launchOnPairedServer(ctx, owner, launch, prompt)
    }
    const published = Promise.withResolvers<unknown>()
    const launched = effect(
      ctx,
      'agent.launch',
      {
        ...launch,
        // The prompt rides the launch, so the runtime hands it to the agent as it starts, with
        // the proof a Windows host needs.
        ...(prompt ? { prompt: { text: prompt, delivery: 'submit' as const } } : {})
      },
      published.resolve
    )
    // The prompt can outlive the host call while the agent's composer opens.
    const { handle: terminalId } = agentLaunchAnswer.parse(
      await Promise.race([published.promise, launched])
    ).outcome
    // A plugin that lost approval, or a worker that cancelled, while the call ran gains no close
    // rights from it.
    ctx.scope.assertActive()
    if (!ctx.scope.signal?.aborted) {
      recordPluginOpenedTerminal(ctx.pluginId, terminalId)
    }
    if (prompt) {
      void launched.then(
        (answer: unknown) => {
          logPromptFate(ctx, promptFateOf(answer), terminalId)
        },
        (error: unknown) => {
          logPromptFate(ctx, 'not-reached', terminalId)
          ctx.scope.log?.(
            `agent.launch: the prompt did not reach ${terminalId}: ${failureDetail(error)}`
          )
        }
      )
    }
    return { terminalId }
  }),
  'editor.open': bind(api['editor.open'], async ({ workspaceId, path }, { services, scope }) => {
    scope.assertActive()
    await renderer(services).openFile(workspaceId, path)
    return { opened: true as const }
  }),
  'commands.run': bind(api['commands.run'], async ({ action }, { pluginId, services, scope }) => {
    scope.assertActive()
    claimPluginReplacedActionRun(pluginId, action)
    // Always Orca's own action, never a plugin command that replaces it: a replacement that
    // calls commands.run for the original would otherwise call itself.
    await renderer(services).runAction(action)
    return { ran: true as const }
  })
} satisfies Record<string, BoundPluginHostMethod>

/**
 * A launch on the server that owns the workspace.
 *
 * The paired server answers only when its launch is done, so the prompt rides the launch
 * command when the agent takes it there; an agent that takes its prompt only after it starts
 * gets a second call, which the plugin does not wait for.
 */
async function launchOnPairedServer(
  ctx: PluginHostMethodContext,
  owner: { environmentId: string; pairedHosts: PluginPairedHosts },
  launch: {
    target: { kind: 'existing'; worktree: string }
    agent: string
    surface: 'terminal'
    presentation: 'background'
    launchSource: 'plugin'
  },
  prompt: string | undefined
): Promise<{ terminalId: string }> {
  const launchPrompt = launchPromptFor(launch.agent, prompt)
  const answer = await pairedEffect(ctx, owner, 'agent.launch', {
    ...launch,
    ...(launchPrompt ? { prompt: launchPrompt } : {})
  })
  const terminalId = agentLaunchAnswer.parse(answer).outcome.handle
  // A plugin that lost approval, or a worker that cancelled, while the call ran gains no close
  // rights from it.
  ctx.scope.assertActive()
  if (!ctx.scope.signal?.aborted) {
    recordPluginOpenedTerminal(ctx.pluginId, terminalId)
  }
  if (!prompt) {
    return { terminalId }
  }
  if (launchPrompt) {
    logPromptFate(ctx, promptFateOf(answer), terminalId)
    return { terminalId }
  }
  // The agent takes its prompt only after it starts: hand it to the running agent's composer.
  void pairedEffect(ctx, owner, 'agent.launch', {
    ...launch,
    reuseTerminal: { handle: terminalId },
    prompt: { text: prompt, delivery: 'submit' as const }
  })
    .then((delivered: unknown) => {
      logPromptFate(ctx, promptFateOf(delivered), terminalId)
    })
    .catch((error: unknown) => {
      ctx.scope.log?.(
        `agent.launch: the prompt did not reach ${terminalId}: ${failureDetail(error)}`
      )
    })
  return { terminalId }
}
