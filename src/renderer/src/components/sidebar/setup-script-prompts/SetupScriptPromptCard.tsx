import React, { Suspense, useCallback, useMemo, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'

import { useMountedRef } from '@/hooks/useMountedRef'
import {
  buildImportedHookSettings,
  formatCandidateProvenance,
  formatCandidateSource,
  getDetectedSetupPreviewContent,
  isSetupScriptPromptDismissed,
  isSilentSetupScriptPromptState
} from '@/runtime/repo-hooks/setup-script-prompt'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import type { SetupScriptImportCandidate } from '../../../../../shared/workspace-setup/setup-script-imports'

import { showSavedInProjectSettingsToast } from './SetupScriptPromptToast'
import { openSetupScriptSettings } from './open-setup-script-settings'
import {
  findSetupScriptPromptRepo,
  getSelectedSetupCandidate,
  isSharedSetupIgnored,
  markSetupScriptPromptSaved,
  type SetupScriptChoice,
  type SetupScriptDraftEdit,
  type SetupScriptPromptState
} from './setup-script-prompt-render-state'
import { useSetupScriptPromptRevalidation } from './useSetupScriptPromptRevalidation'
import { useSetupScriptPromptInspection } from './useSetupScriptPromptInspection'
import { invalidateCachedSetupScriptPromptState } from './setup-script-prompt-inspection-cache'
import { useRenderedSetupScriptPromptState } from './useRenderedSetupScriptPromptState'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { getRepoHostIdentity } from '../../../../../shared/repository/repo-host-identity'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import { runWithFinally } from '@/lib/run-with-finally'

const SetupScriptPromptCardShell = lazy(() =>
  import('./SetupScriptPromptCardShell').then((module) => ({
    default: module.SetupScriptPromptCardShell
  }))
)

function SetupScriptPromptCard(): React.JSX.Element | null {
  const t = useTranslate()
  useUiLanguageRevision()
  const sidebarOpen = useAppStore((s) => s.sidebarOpen)
  const repos = useAppStore((s) => s.repos)
  const activeRepoId = useAppStore((s) => s.activeRepoId)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorktree = useWorktreeById(activeWorktreeId)
  const settings = useAppStore((s) => s.settings)
  const updateRepo = useAppStore((s) => s.updateRepo)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const setSettingsSearchQuery = useAppStore((s) => s.setSettingsSearchQuery)
  const dismissedRepoIds = useAppStore((s) => s.setupScriptPromptDismissedRepoIds)
  const dismissSetupScriptPrompt = useAppStore((s) => s.dismissSetupScriptPrompt)
  const [promptState, setPromptState] = useState<SetupScriptPromptState | null>(null)
  const [setupDraftEdit, setSetupDraftEdit] = useState<SetupScriptDraftEdit | null>(null)
  const [setupChoice, setSetupChoice] = useState<SetupScriptChoice | null>(null)
  const [importingRepoHostIdentity, setImportingRepoHostIdentity] = useState<string | null>(null)
  const [inspectionRetryKey, setInspectionRetryKey] = useState(0)
  const mountedRef = useMountedRef()

  const activeRepo = useMemo(
    () => findSetupScriptPromptRepo({ repos, activeRepoId, activeWorktree, settings }),
    [activeRepoId, activeWorktree, repos, settings]
  )
  const activeRepoHostIdentity = activeRepo ? getRepoHostIdentity(activeRepo) : null
  const isDismissed = activeRepoHostIdentity
    ? isSetupScriptPromptDismissed(activeRepoHostIdentity, dismissedRepoIds)
    : false
  const editedSetupDraft =
    setupDraftEdit?.repoHostIdentity === activeRepoHostIdentity ? setupDraftEdit.draft : null

  useSetupScriptPromptInspection({
    activeRepo,
    isDismissed,
    sidebarOpen,
    settings,
    inspectionRetryKey,
    setPromptState,
    setSetupDraftEdit
  })

  const handleSetupDraftChange = useCallback(
    (draft: string) => {
      if (activeRepoHostIdentity) {
        setSetupDraftEdit({ repoHostIdentity: activeRepoHostIdentity, draft })
      }
    },
    [activeRepoHostIdentity]
  )

  const handleChoiceChange = useCallback(
    (choice: string) => {
      if (activeRepoHostIdentity) {
        setSetupChoice({ repoHostIdentity: activeRepoHostIdentity, choice })
        setSetupDraftEdit(null)
      }
    },
    [activeRepoHostIdentity]
  )

  const openLocalCommandSettings = useCallback(
    (repoId: string, hostId: ReturnType<typeof getRepoExecutionHostId>) =>
      openSetupScriptSettings({
        repoId,
        hostId,
        setSettingsSearchQuery,
        openSettingsTarget,
        openSettingsPage
      }),
    [openSettingsPage, openSettingsTarget, setSettingsSearchQuery]
  )

  const handleRetryInspection = useCallback(() => {
    setInspectionRetryKey((value) => value + 1)
  }, [])

  useSetupScriptPromptRevalidation({
    activeRepo,
    isDismissed,
    sidebarOpen,
    promptState,
    requestRevalidation: handleRetryInspection
  })

  const handleConfigure = useCallback(() => {
    if (!activeRepo) {
      return
    }

    openLocalCommandSettings(activeRepo.id, getRepoExecutionHostId(activeRepo))
  }, [activeRepo, openLocalCommandSettings])

  const handleDismiss = useCallback(() => {
    if (activeRepo && activeRepoHostIdentity) {
      dismissSetupScriptPrompt(activeRepoHostIdentity)
    }
  }, [activeRepo, activeRepoHostIdentity, dismissSetupScriptPrompt])

  const saveSetupCandidate = useCallback(
    async (input: {
      candidate: SetupScriptImportCandidate
      hasSharedHooks: boolean
      actionPrefix: 'save_detected_setup' | 'import'
      editedBeforeSave?: boolean
    }) => {
      const { candidate, hasSharedHooks, actionPrefix } = input
      if (!activeRepo) {
        return
      }
      const importedRepoHostIdentity = getRepoHostIdentity(activeRepo)
      const importedHostId = getRepoExecutionHostId(activeRepo)
      setImportingRepoHostIdentity(importedRepoHostIdentity)
      await runWithFinally(
        async () => {
          try {
            const importedRepoId = activeRepo.id
            const nextSettings = buildImportedHookSettings(activeRepo, candidate, hasSharedHooks)
            const didUpdate = await updateRepo(
              activeRepo.id,
              { hookSettings: nextSettings },
              { hostId: importedHostId }
            )
            if (!didUpdate) {
              if (mountedRef.current) {
                toast.error(
                  translate(
                    'auto.components.sidebar.SetupScriptPromptCard.888b83bf78',
                    'Failed to save setup script'
                  )
                )
              }
              return
            }

            invalidateCachedSetupScriptPromptState(importedRepoHostIdentity)
            if (actionPrefix === 'save_detected_setup') {
              if (mountedRef.current) {
                setPromptState((current) =>
                  markSetupScriptPromptSaved(current, importedRepoHostIdentity)
                )
                showSavedInProjectSettingsToast({
                  onOpenSettings: () => openLocalCommandSettings(importedRepoId, importedHostId),
                  description: translate(
                    'auto.components.sidebar.SetupScriptPromptCard.a49196d538',
                    'Runs when Loom creates a new worktree.'
                  )
                })
              }
              return
            }
            if (mountedRef.current) {
              setPromptState((current) =>
                markSetupScriptPromptSaved(current, importedRepoHostIdentity)
              )
              // Skipped fields were listed in the review dialog before saving; the toast only confirms.
              showSavedInProjectSettingsToast({
                onOpenSettings: () => openLocalCommandSettings(importedRepoId, importedHostId),
                description: translate(
                  'auto.components.sidebar.SetupScriptPromptCard.savedSetupCommand',
                  'Saved the setup command.'
                )
              })
            }
          } catch (error) {
            console.warn('[setup-script-prompt] Failed to save setup script:', error)
            if (mountedRef.current) {
              toast.error(
                translate(
                  'auto.components.sidebar.SetupScriptPromptCard.888b83bf78',
                  'Failed to save setup script'
                )
              )
            }
          }
        },
        () => {
          if (mountedRef.current) {
            setImportingRepoHostIdentity((current) =>
              current === importedRepoHostIdentity ? null : current
            )
          }
        }
      )
    },
    [activeRepo, mountedRef, openLocalCommandSettings, updateRepo]
  )

  const handleImport = useCallback(async () => {
    const selected = getSelectedSetupCandidate(promptState, setupChoice)
    if (!activeRepo || promptState?.status !== 'ok' || !selected) {
      return
    }
    const isPackageManagerCandidate = selected.provider === 'package-manager'
    const setupDraft = editedSetupDraft ?? selected.setup
    const actionPrefix = isPackageManagerCandidate ? 'save_detected_setup' : 'import'
    const editedBeforeSave =
      isPackageManagerCandidate && setupDraft.trim() !== selected.setup.trim()
    const candidate = isPackageManagerCandidate
      ? {
          ...selected,
          setup: setupDraft.trim()
        }
      : selected
    if (!candidate.setup) {
      toast.error(
        translate(
          'auto.components.sidebar.SetupScriptPromptCard.70715947fb',
          'Setup script cannot be empty'
        )
      )
      return
    }

    await saveSetupCandidate({
      candidate,
      hasSharedHooks: promptState.hasSharedHooks,
      actionPrefix,
      editedBeforeSave: isPackageManagerCandidate ? editedBeforeSave : undefined
    })
  }, [activeRepo, editedSetupDraft, promptState, saveSetupCandidate, setupChoice])

  const promptTargetHidden =
    !sidebarOpen ||
    !activeRepo ||
    !activeRepoHostIdentity ||
    !isGitRepoKind(activeRepo) ||
    isDismissed
  const renderedPromptState = useRenderedSetupScriptPromptState({
    promptState,
    activeRepoId: activeRepo?.id ?? null,
    activeRepoHostIdentity,
    promptTargetHidden
  })

  if (
    promptTargetHidden ||
    !activeRepo ||
    !renderedPromptState ||
    (renderedPromptState.status === 'ok' && renderedPromptState.hasEffectiveSetup) ||
    isSilentSetupScriptPromptState(renderedPromptState)
  ) {
    return null
  }

  const isInspectionError = renderedPromptState.status === 'error'
  const candidate = getSelectedSetupCandidate(renderedPromptState, setupChoice)
  const choices = renderedPromptState.status === 'ok' ? (renderedPromptState.choices ?? []) : []
  const isPackageManagerSuggestion = candidate?.provider === 'package-manager'
  const sharedSetupIgnored = isSharedSetupIgnored(renderedPromptState, activeRepo)
  const candidateSource = candidate ? formatCandidateSource(candidate, t) : null
  const candidateProvenance = candidate ? formatCandidateProvenance(candidate) : null
  const detectedSetupPreview = candidate
    ? getDetectedSetupPreviewContent(candidate, editedSetupDraft ?? candidate.setup)
    : null

  return (
    <Suspense fallback={null}>
      <SetupScriptPromptCardShell
        repoBadgeColor={activeRepo.badgeColor}
        repoDisplayName={activeRepo.displayName}
        isInspectionError={isInspectionError}
        sharedSetupIgnored={sharedSetupIgnored}
        isPackageManagerSuggestion={Boolean(isPackageManagerSuggestion && candidate)}
        candidateSource={candidateSource}
        candidateProvenance={candidateProvenance}
        detectedSetupPreview={detectedSetupPreview}
        choices={choices.flatMap((entry) => entry.choice ?? [])}
        selectedChoice={candidate?.choice ?? null}
        isImporting={importingRepoHostIdentity === activeRepoHostIdentity}
        renderedStateOk={renderedPromptState.status === 'ok'}
        onDismiss={handleDismiss}
        onRetryInspection={handleRetryInspection}
        onConfigure={handleConfigure}
        onImport={() => void handleImport()}
        onChoiceChange={handleChoiceChange}
        onSetupDraftChange={handleSetupDraftChange}
      />
    </Suspense>
  )
}

export default React.memo(SetupScriptPromptCard)
