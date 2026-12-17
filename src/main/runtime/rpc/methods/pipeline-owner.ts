import type { RpcContext } from '../core'

/** Pipelines answer only to their human owner: an agent or the CLI may neither set one up nor decide. */
export function requireOwner(context: Pick<RpcContext, 'caller'>): string {
  const kind = context.caller?.kind
  if (kind === 'desktop' || kind === 'paired-device') {
    return kind
  }
  throw new Error('Only the owner can do this, in the Pipelines page.')
}

export const OWNER_ONLY = { permission: 'workspace', share: 'not-shared' } as const
