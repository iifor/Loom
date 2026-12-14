import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { LoomRebaseMarker } from '../panel/worktree-operation-store'
import { loomRebaseMarkerIsRetired, loomRebaseMarkerMatches } from './loom-rebase-marker'

/** After Loom's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useLoomRebaseMarker({
  branchName,
  operationStore,
  loomRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  loomRebase: LoomRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    loomRebase !== null && loomRebaseMarkerMatches(loomRebase, branchName, remoteStatus)
  const retired =
    loomRebase !== null && loomRebaseMarkerIsRetired(loomRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && loomRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().loomRebase
    if (retired) {
      operationStore.setState({ loomRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        loomRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}
