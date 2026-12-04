import type { KeybindingActionId } from '../../../../../shared/keybindings/types'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'

type TabSwitchShortcutContext = {
  event: KeyboardEvent
  floatingWorkspaceFocused: boolean
  matchShortcut: (actionId: KeybindingActionId) => boolean
  notifyTerminalCapture: (actionId: KeybindingActionId) => void
}

/**
 * The tab-switching chords: the recent list, one type, every type, the terminal, and the move
 * shortcuts. The recent-switcher chord itself is owned by the caller, so this only claims the
 * directional shortcuts.
 */
export function handleTerminalWorkspaceTabSwitchShortcuts({
  event,
  floatingWorkspaceFocused,
  matchShortcut,
  notifyTerminalCapture
}: TabSwitchShortcutContext): void {
  // Claim held repeats without switching again, or the newly active terminal receives the shortcut’s byte fallback.
  const claimTabSwitch = (): boolean => {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    return !event.repeat
  }
  if (matchShortcut('tab.previousRecent')) {
    if (claimTabSwitch()) {
      dispatchWorkspaceTabCommand({
        type: 'previous-recent',
        floatingPanelOwned: floatingWorkspaceFocused
      })
    }
    return
  }
  const switchSameTypeDirection = matchShortcut('tab.nextSameType')
    ? 1
    : matchShortcut('tab.previousSameType')
      ? -1
      : null
  const switchAllTypesDirection = matchShortcut('tab.nextAllTypes')
    ? 1
    : matchShortcut('tab.previousAllTypes')
      ? -1
      : null
  if (switchSameTypeDirection !== null || switchAllTypesDirection !== null) {
    if (!claimTabSwitch()) {
      return
    }
    notifyTerminalCapture(
      switchAllTypesDirection !== null
        ? switchAllTypesDirection === 1
          ? 'tab.nextAllTypes'
          : 'tab.previousAllTypes'
        : switchSameTypeDirection === 1
          ? 'tab.nextSameType'
          : 'tab.previousSameType'
    )
    dispatchWorkspaceTabCommand({
      type: 'switch',
      direction: switchAllTypesDirection ?? switchSameTypeDirection ?? 1,
      scope: switchAllTypesDirection !== null ? 'all-types' : 'same-type',
      floatingPanelOwned: floatingWorkspaceFocused
    })
  }
  const terminalTabDirection = matchShortcut('tab.nextTerminal')
    ? 1
    : matchShortcut('tab.previousTerminal')
      ? -1
      : null
  if (terminalTabDirection !== null && claimTabSwitch()) {
    dispatchWorkspaceTabCommand({
      type: 'switch',
      direction: terminalTabDirection,
      scope: 'terminal',
      floatingPanelOwned: floatingWorkspaceFocused
    })
  }
  const moveTabDirection = matchShortcut('tab.moveRight')
    ? 1
    : matchShortcut('tab.moveLeft')
      ? -1
      : null
  if (moveTabDirection !== null && claimTabSwitch()) {
    notifyTerminalCapture(moveTabDirection === 1 ? 'tab.moveRight' : 'tab.moveLeft')
    dispatchWorkspaceTabCommand({
      type: 'move',
      direction: moveTabDirection,
      floatingPanelOwned: floatingWorkspaceFocused
    })
  }
}
