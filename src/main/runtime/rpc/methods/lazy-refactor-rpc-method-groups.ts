import { prefixRpcMethodGroup, type LazyRpcMethodGroup } from '../lazy-rpc-method-group'

export const LAZY_REFACTOR_RPC_METHOD_GROUPS: readonly LazyRpcMethodGroup[] = [
  prefixRpcMethodGroup(
    ['refactor.'],
    async () => (await import('./refactor/refactor-methods')).REFACTOR_METHODS
  )
]
