import { isLoomSessionId, type LoomSessionId } from './loom-session-address'

/** A literal Loom session id for a test, checked by the same predicate production uses. */
export function testLoomSessionId(id: string): LoomSessionId {
  if (!isLoomSessionId(id)) {
    throw new Error(`Not a Loom session id: ${id}`)
  }
  return id
}
