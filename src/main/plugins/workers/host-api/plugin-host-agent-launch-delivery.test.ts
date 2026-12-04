import { describe, expect, it } from 'vitest'
import { PLUGIN_WORKSPACE_ACTION_HANDLERS } from './plugin-host-workspace-method-bindings'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'

/** The calls the plugin's worker made on this machine. */
function localContext(
  runtimeCalls: { method: string; params: unknown }[]
): PluginHostMethodContext {
  return {
    pluginId: 'stablyai.spec-board',
    surface: 'worker',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test drives one method, and the host services it does not fill in are never read by it
    services: {
      runtimeRpc: async (method: string, params: unknown) => {
        runtimeCalls.push({ method, params })
        return {
          outcome: { kind: 'terminal', handle: 'local-handle' },
          prompt: { delivery: 'submit', outcome: 'handed-to-terminal' }
        }
      }
    } as unknown as PluginHostServices,
    scope: { assertActive: () => {} }
  }
}

describe('the prompt of a launch', () => {
  it('rides the launch when the agent takes it on its launch command', async () => {
    const runtimeCalls: { method: string; params: unknown }[] = []
    const prepared = PLUGIN_WORKSPACE_ACTION_HANDLERS['agent.launch'].prepare({
      workspaceId: 'wt-local-1',
      agent: 'claude',
      prompt: 'do the work'
    })

    expect(prepared.ok).toBe(true)
    if (!prepared.ok) {
      return
    }
    await prepared.execute(localContext(runtimeCalls))

    // One call, and the prompt is in it: a Windows host cannot prove an agent in front of its
    // shell, so a prompt pasted into a running agent would never arrive there.
    expect(runtimeCalls).toHaveLength(1)
    expect(runtimeCalls[0]?.params).toMatchObject({
      prompt: { text: 'do the work', delivery: 'submit' }
    })
  })

  it('carries the prompt on the launch even for an agent that takes it only after it starts', async () => {
    const runtimeCalls: { method: string; params: unknown }[] = []
    const prepared = PLUGIN_WORKSPACE_ACTION_HANDLERS['agent.launch'].prepare({
      workspaceId: 'wt-local-1',
      agent: 'ante',
      prompt: 'do the work'
    })

    expect(prepared.ok).toBe(true)
    if (!prepared.ok) {
      return
    }
    await prepared.execute(localContext(runtimeCalls))

    // Such an agent refuses a prompt on its launch command, but the runtime, not this host,
    // decides that: the launch still carries the prompt, so no host can drop it on the way.
    expect(runtimeCalls).toHaveLength(1)
    expect(runtimeCalls[0]?.params).toMatchObject({
      prompt: { text: 'do the work', delivery: 'submit' }
    })
  })
})
