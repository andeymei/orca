import { prefixRpcMethodGroup, type LazyRpcMethodGroup } from '../lazy-rpc-method-group'

export const LAZY_CODE_COMPLETION_RPC_METHOD_GROUPS: readonly LazyRpcMethodGroup[] = [
  prefixRpcMethodGroup(
    ['codeCompletion.'],
    async () => (await import('./code-completion/code-completion-methods')).CODE_COMPLETION_METHODS
  )
]
