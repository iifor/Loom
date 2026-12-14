import { NODE_RUNTIME_PIN } from '../../node-runtime/node-runtime-pin'
import type { LoomdPreflightRuntimeIdentity } from './loomd-profile-preflight'

/** What a Node slot's candidate must report: the pinned runtime, never a host Node. */
export const LOOMD_NODE_RUNTIME_IDENTITY: LoomdPreflightRuntimeIdentity = {
  runtime: 'node',
  runtimeVersion: NODE_RUNTIME_PIN.version
}
