// A caller that launches an agent and then sends it a prompt reuses the terminal it was given.
// The agent is still starting then, so the reuse waits for it instead of dropping the prompt.
import { describe, expect, it, vi } from 'vitest'
import type { AgentLaunchIntent } from '../../../../../shared/agent-launch/contracts/agent-launch-intent'
import type { AgentLaunchParams } from '../../../../../shared/rpc-contract/agent-launch/agent-launch-params'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import {
  REUSED_TERMINAL_AGENT_READY_TIMEOUT_MS,
  resolveUnlaunchedIntent,
  validateReusedTerminal,
  type ReusedTerminalReadinessClock,
  type ReusedTerminalRuntime
} from './agent-launch-intent-resolution'

const intent: AgentLaunchIntent = {
  agent: 'claude',
  target: { kind: 'existing', worktree: 'repo-1::/repo/app' },
  reuseTerminal: { handle: 'term-1' }
}

/** A clock the test runs by hand: the wait never sleeps for real. */
function testClock(): ReusedTerminalReadinessClock & { sleeps: number } {
  let now = 0
  const clock = {
    sleeps: 0,
    now: () => now,
    sleep: async (ms: number) => {
      now += ms
      clock.sleeps += 1
    }
  }
  return clock
}

/** A terminal whose agent proves itself on the check after `startsAfter`; never when negative. */
function terminalRuntime(startsAfter: number): ReusedTerminalRuntime & { checks: number } {
  let checks = 0
  const terminal = {
    get checks() {
      return checks
    },
    showTerminal: async () => ({ worktreeId: 'repo-1::/repo/app' }),
    isTerminalRunningAgent: async () => {
      checks += 1
      return startsAfter >= 0 && checks > startsAfter
    }
  }
  return terminal
}

describe('a reused terminal', () => {
  it('waits for an agent that is still starting', async () => {
    const clock = testClock()
    const terminal = terminalRuntime(2)
    // The agent proves itself on the third check: the reuse must not refuse before that.
    await validateReusedTerminal(intent, terminal, undefined, clock)
    expect(clock.sleeps).toBe(2)
    expect(terminal.checks).toBe(3)
  })

  it('refuses a terminal that never runs the agent', async () => {
    const clock = testClock()
    await expect(
      validateReusedTerminal(intent, terminalRuntime(-1), undefined, clock)
    ).rejects.toThrow('agent_launch_terminal_not_running_agent')
    expect(clock.now()).toBeGreaterThanOrEqual(REUSED_TERMINAL_AGENT_READY_TIMEOUT_MS)
  })

  it('refuses a terminal that belongs to another workspace', async () => {
    const other: ReusedTerminalRuntime = {
      showTerminal: async () => ({ worktreeId: 'repo-2::/repo/other' }),
      isTerminalRunningAgent: async () => true
    }
    await expect(validateReusedTerminal(intent, other, undefined, testClock())).rejects.toThrow(
      'agent_launch_terminal_worktree_mismatch'
    )
  })

  it('ends the wait when the caller gives up', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      validateReusedTerminal(intent, terminalRuntime(-1), controller.signal, testClock())
    ).rejects.toThrow('agent_launch_terminal_not_running_agent')
  })
})

function resolveWithDisabled(disabledTuiAgents: string[], params: Partial<AgentLaunchParams>) {
  const showTerminalWorkspaceLaunchScope = vi.fn(async () => {
    throw new Error('workspace_resolved')
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: resolution reads only these members before the stubbed workspace lookup throws.
  const runtime = {
    requireStore: () => ({ getSettings: () => ({ disabledTuiAgents }) }),
    showTerminalWorkspaceLaunchScope
  } as unknown as OrcaRuntimeService
  const resolved = resolveUnlaunchedIntent(
    { agent: 'opencode', target: { kind: 'existing', worktree: 'id:wt' }, ...params },
    runtime,
    null
  )
  return { resolved, showTerminalWorkspaceLaunchScope }
}

describe('resolveUnlaunchedIntent', () => {
  it.each(['chat', 'terminal'] as const)(
    'refuses a disabled agent on the %s surface before resolving its workspace',
    async (surface) => {
      const { resolved, showTerminalWorkspaceLaunchScope } = resolveWithDisabled(['opencode'], {
        surface
      })
      await expect(resolved).rejects.toMatchObject({
        code: 'agent_unconfigured',
        message: 'Agent opencode is disabled. Choose an enabled agent.'
      })
      expect(showTerminalWorkspaceLaunchScope).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['an enabled agent', ['codex'], { surface: 'chat' as const }],
    [
      'a prompt for a terminal a disabled agent already runs',
      ['opencode'],
      { reuseTerminal: { handle: 'term-1' } }
    ]
  ])('resolves %s', async (_, disabled, params) => {
    const { resolved, showTerminalWorkspaceLaunchScope } = resolveWithDisabled(disabled, params)
    await expect(resolved).rejects.toThrow('workspace_resolved')
    expect(showTerminalWorkspaceLaunchScope).toHaveBeenCalledOnce()
  })

  describe('reusing a terminal that shows no agent yet', () => {
    function resolveReuse(launchStarting: boolean, signal?: AbortSignal) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reuse resolution reads only these members.
      const runtime = {
        showTerminalWorkspaceLaunchScope: async () => ({
          id: 'wt',
          path: '/wt',
          connectionId: null
        }),
        showTerminal: async () => ({ worktreeId: 'wt' }),
        isTerminalLaunchStarting: (handle: string, agent: string) =>
          launchStarting && handle === 'term-1' && agent === 'antigravity',
        isTerminalRunningAgent: async () => false
      } as unknown as OrcaRuntimeService
      return resolveUnlaunchedIntent(
        {
          agent: 'antigravity',
          target: { kind: 'existing', worktree: 'id:wt' },
          reuseTerminal: { handle: 'term-1' }
        },
        runtime,
        null,
        signal ? { signal } : {}
      )
    }

    it("passes while Orca's launch of the agent is still starting", async () => {
      await expect(resolveReuse(true)).resolves.toMatchObject({
        intent: { reuseTerminal: { handle: 'term-1' } }
      })
    })

    it('refuses once no launch is starting', async () => {
      // The caller gives up instead of waiting out the readiness budget.
      await expect(resolveReuse(false, AbortSignal.abort())).rejects.toThrow(
        'agent_launch_terminal_not_running_agent'
      )
    })
  })
})
