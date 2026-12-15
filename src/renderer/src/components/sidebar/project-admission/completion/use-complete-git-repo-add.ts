import { useCallback } from 'react'

import type { AddRepoExistingWorkspaceSource } from '../../../../../../shared/telemetry/schemas/telemetry-property-schemas'

import { finishProjectAddWithDefaultCheckout } from './project-added-default-checkout'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

export type GitRepoAddOutcome = { importedProjectGroupId?: string }

export type CompleteGitRepoAdd = (
  repoId: string,
  source: AddRepoExistingWorkspaceSource,
  executionHostId?: ExecutionHostId,
  outcome?: GitRepoAddOutcome
) => Promise<void>

type CompleteGitRepoAddOptions = {
  closeModal: () => void
  finishProjectAdd?: CompleteGitRepoAdd
}

export function useCompleteGitRepoAdd({
  closeModal,
  finishProjectAdd
}: CompleteGitRepoAddOptions): CompleteGitRepoAdd {
  return useCallback(
    async (
      repoId: string,
      source: AddRepoExistingWorkspaceSource,
      executionHostId?: ExecutionHostId,
      outcome?: GitRepoAddOutcome
    ): Promise<void> => {
      if (finishProjectAdd) {
        await finishProjectAdd(repoId, source, executionHostId, outcome)
        return
      }
      await finishProjectAddWithDefaultCheckout({
        repoId,
        source,
        executionHostId,
        closeModal
      })
    },
    [closeModal, finishProjectAdd]
  )
}
