import { isAgentSessionId } from './agent-session-id'
import { isTerminalHandle } from '../../terminal/terminal-handle-prefix'
import { LOOM_SESSION_ADDRESS_PREFIX } from './loom-session-address-prefix'

/** Loom-minted structured session identity (record id/LOOM_AGENT_SESSION_ID), never provider identity. Orchestration stores bare lineage-root ids after /clear,
 * not live replacement ids; derive mail spelling loom_session_id:<id> alongside run:/dispatch: addresses.
 * Resolve execution location from records. PTYs have no id today; never use pane keys because later agents inherit panes. */

declare const loomSessionIdBrand: unique symbol
declare const loomSessionAddressBrand: unique symbol

/** A bare Loom session id; only `isLoomSessionId` and `parseLoomSessionAddress` produce one. */
export type LoomSessionId = string & { readonly [loomSessionIdBrand]: true }
/** An `loom_session_id:<id>` mail address; only `formatLoomSessionAddress` produces one. */
export type LoomSessionAddress = string & { readonly [loomSessionAddressBrand]: true }

export function isLoomSessionId(id: string): id is LoomSessionId {
  return isAgentSessionId(id) && !isTerminalHandle(id)
}

/** A plain random UUID; the agent is on the record, never in the ID. */
export function createLoomSessionId(randomUuid: () => string): LoomSessionId {
  const id = randomUuid()
  // Always true for a UUID; the check brands the id without a type assertion.
  if (!isLoomSessionId(id)) {
    throw new Error(`Not a Loom session id: ${id}`)
  }
  return id
}

export function formatLoomSessionAddress(loomSessionId: LoomSessionId): LoomSessionAddress {
  const address = `${LOOM_SESSION_ADDRESS_PREFIX}${loomSessionId}`
  // Always true for a checked id; the check brands the address without a type assertion.
  if (!isLoomSessionAddress(address)) {
    throw new Error(`Not a Loom session id: ${loomSessionId}`)
  }
  return address
}

/** The bare Loom session id of an `loom_session_id:<id>` address; anything else reads as null. */
export function parseLoomSessionAddress(address: string | null | undefined): LoomSessionId | null {
  if (!address?.startsWith(LOOM_SESSION_ADDRESS_PREFIX)) {
    return null
  }
  const id = address.slice(LOOM_SESSION_ADDRESS_PREFIX.length)
  return isLoomSessionId(id) ? id : null
}

function isLoomSessionAddress(address: string): address is LoomSessionAddress {
  return parseLoomSessionAddress(address) !== null
}
