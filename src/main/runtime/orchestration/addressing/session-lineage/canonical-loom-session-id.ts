import {
  isLoomSessionId,
  type LoomSessionId
} from '../../../../../shared/agent-session/identity/loom-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalLoomSessionId(
  loomSessionId: LoomSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): LoomSessionId {
  return createCanonicalLoomSessionResolver(store)(loomSessionId)
}

/** A chat row's Loom session ID: its conversation's /clear root, from one lineage index. */
export function createChatLoomSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalLoomSessionResolver(store)
  return (sessionId) => (isLoomSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalLoomSessionResolver(
  store: ClearLineageReader | null
): (id: LoomSessionId) => LoomSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalLoomSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalLoomSessionFromPredecessor(id, (session) => store.listClearedFrom!(session).at(-1))
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalLoomSessionFromEdges(id, edges)
}

export function canonicalLoomSessionFromEdges(
  loomSessionId: LoomSessionId,
  clearedFrom: ReadonlyMap<string, string>
): LoomSessionId {
  return canonicalLoomSessionFromPredecessor(loomSessionId, (id) => clearedFrom.get(id))
}

function canonicalLoomSessionFromPredecessor(
  loomSessionId: LoomSessionId,
  predecessor: (id: string) => string | undefined
): LoomSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = loomSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as Loom session ids; one that is not cannot name the conversation.
  return isLoomSessionId(root) ? root : loomSessionId
}
