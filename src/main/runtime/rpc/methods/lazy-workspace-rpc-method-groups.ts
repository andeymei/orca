import { AUTO_NAME_RPC_METHODS } from '../../../../shared/worktree/branch-auto-rename-attempt'
import { prefixRpcMethodGroup, type LazyRpcMethodGroup } from '../lazy-rpc-method-group'

/**
 * The workspace family: worktrees, their cleanup, and the projects and folders they come from.
 * The auto-name methods come first because their exact names also carry the `worktree.` prefix,
 * and the loader keeps the first group that matches.
 */
export const LAZY_WORKSPACE_RPC_METHOD_GROUPS: readonly LazyRpcMethodGroup[] = [
  prefixRpcMethodGroup(
    [],
    async () =>
      (await import('./workspaces/worktree-auto-name-methods')).WORKTREE_AUTO_NAME_METHODS,
    { exactNames: Object.values(AUTO_NAME_RPC_METHODS) }
  ),
  prefixRpcMethodGroup(
    ['worktree.'],
    async () => (await import('./workspaces/worktree')).WORKTREE_METHODS
  ),
  prefixRpcMethodGroup(
    ['workspaceCleanup.'],
    async () =>
      (await import('./workspaces/workspace-cleanup-runner-methods'))
        .WORKSPACE_CLEANUP_RUNNER_METHODS
  ),
  prefixRpcMethodGroup(
    ['repo.', 'project.', 'projectGroup.', 'projectHostSetup.', 'folderWorkspace.'],
    async () => (await import('./projects/repo')).REPO_METHODS
  )
]
