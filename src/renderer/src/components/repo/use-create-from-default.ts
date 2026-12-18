import { useEffect, useState } from 'react'
import type { Repo } from '../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  branchRefLabel,
  probedDefaultBranchRef
} from '../../../../shared/git/refs/branch-ref-label'
import {
  getRuntimeRepoBaseRefDefault,
  searchRuntimeRepoBaseRefs
} from '@/runtime/source-control/references/runtime-repo-client'
import { isRuntimeRepoRefSearchQueryWithinLimit } from '@/runtime/source-control/references/runtime-repo-search-bounds'

export function useCreateFromDefault(
  repo: Repo | undefined,
  searchResults: readonly string[],
  checkSavedBranch: boolean
): string | null {
  const repoId = repo?.id
  const hostId = repo && getRepoExecutionHostId(repo)
  const configured = repo?.worktreeBaseRef
  const saved = checkSavedBranch ? configured : undefined
  const [primary, setPrimary] = useState<string | null>(null)
  const [staleRef, setStaleRef] = useState<string | null>(null)

  useEffect(() => {
    if (!repoId || !hostId) {
      return
    }
    let cancelled = false
    setPrimary(null)
    setStaleRef(null)
    void getRuntimeRepoBaseRefDefault(hostId, repoId)
      .then(async ({ defaultBaseRef }) => {
        if (cancelled) {
          return
        }
        setPrimary(defaultBaseRef)
        if (!saved || !defaultBaseRef || saved === defaultBaseRef) {
          return
        }
        // Creation falls back to the primary branch for deleted refs. A full page can't prove absence.
        const label = branchRefLabel(saved)
        if (!isRuntimeRepoRefSearchQueryWithinLimit(label)) {
          return
        }
        const limit = 30
        const refs = await searchRuntimeRepoBaseRefs(hostId, repoId, label, limit)
        const found = refs.some((ref) => ref === saved || branchRefLabel(ref) === saved)
        if (!cancelled && !found && refs.length < limit) {
          setStaleRef(saved)
        }
      })
      .catch(() => {
        // Leave the configured ref or the generic default label on lookup failure.
      })
    return () => {
      cancelled = true
    }
  }, [hostId, repoId, saved])

  return configured && configured !== staleRef
    ? configured
    : probedDefaultBranchRef(primary, searchResults)
}
