import React from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store/index'
import { cn } from '@/lib/class-names'
import { getScreenSubmitModifierLabel } from '@/lib/keyboard/screen-submit-shortcut'
import { useContextualTour } from '@/components/contextual-tours/use-contextual-tour'
import type { AddRepoDialogEntryRequest } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { SparsePresetDraftState } from '@/components/sparse/SparseCheckoutPresetSelect'
import { NewWorkspaceComposerAdvancedSection } from './NewWorkspaceComposerAdvancedSection'
import { NewWorkspaceComposerAgentSection } from './NewWorkspaceComposerAgentSection'
import { NewWorkspaceComposerFooter } from './NewWorkspaceComposerFooter'
import { NewWorkspaceComposerNameSection } from './NewWorkspaceComposerNameSection'
import { ComposerMemberBaseBranchesSection } from '../branch-selection/ComposerMemberBaseBranchesSection'
import { NewWorkspaceComposerProjectSection } from './NewWorkspaceComposerProjectSection'
import { useTranslate } from '@/i18n/use-translate'
import {
  EMPTY_PROJECT_OPTIONS,
  type NewWorkspaceComposerCardProps
} from './new-workspace-composer-card-props'
import { useNewWorkspaceComposerFileDrop } from './use-new-workspace-composer-file-drop'
import { useComposerFileDragOver } from './use-composer-file-drag-over'
import { buildDefaultAgentSettingsUpdate } from '../../../../../shared/agent-launch/choices/default-agent-settings'

export default function NewWorkspaceComposerCard(
  props: NewWorkspaceComposerCardProps
): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const {
    contextualTourSource,
    containerClassName,
    contentClassName,
    composerRef,
    onComposerNodeChange,
    nameInputRef,
    repoId,
    setupConfig,
    setupControlsEnabled = true,
    selectedProjectId = null,
    parentWorktreeId,
    onParentWorktreeIdChange,
    selectedRepoExecutionHostId,
    selectedRepoProjectId,
    activeFolderWorkspaceId,
    onAddProjectOverride,
    onAddProjectEntryRequest
  } = props
  const projectOptions = props.projectOptions ?? EMPTY_PROJECT_OPTIONS
  const { isFileDragOver, dragHandlers } = useComposerFileDragOver()
  const attachDropOwner = useNewWorkspaceComposerFileDrop({
    projectPath: props.selectedRepoPath,
    hostId: selectedRepoExecutionHostId,
    connectionId: props.selectedRepoConnectionId,
    applyDrop: props.onNativeFileDrop
  })
  const openModal = useAppStore((state) => state.openModal)
  const activeModal = useAppStore((state) => state.activeModal)
  const defaultTuiAgent = useAppStore((state) => state.settings?.defaultTuiAgent ?? null)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const nameInputFocusFrameRef = React.useRef<number | null>(null)
  const branchNameInputId = React.useId()
  const projectDescriptionId = React.useId()
  const [sparseDraftState, setSparseDraftState] = React.useState<SparsePresetDraftState>('idle')
  const sparseHasUnsavedChanges = sparseDraftState === 'unsaved'
  const showSetupAgentStartupPolicy =
    setupControlsEnabled && setupConfig !== null && setupConfig.kind !== 'default-tabs'

  const cancelNameInputFocusFrame = React.useCallback((): void => {
    if (nameInputFocusFrameRef.current !== null) {
      cancelAnimationFrame(nameInputFocusFrameRef.current)
      nameInputFocusFrameRef.current = null
    }
  }, [])
  const setComposerNode = React.useCallback(
    (node: HTMLDivElement | null): void => {
      if (!node) {
        cancelNameInputFocusFrame()
      }
      attachDropOwner(node)
      if (composerRef) {
        composerRef.current = node
      }
      onComposerNodeChange?.(node)
    },
    [attachDropOwner, cancelNameInputFocusFrame, composerRef, onComposerNodeChange]
  )
  const focusNameInput = React.useCallback((): void => {
    cancelNameInputFocusFrame()
    nameInputFocusFrameRef.current = requestAnimationFrame(() => {
      nameInputFocusFrameRef.current = null
      nameInputRef?.current?.focus()
    })
  }, [cancelNameInputFocusFrame, nameInputRef])
  const handleAddProject = React.useCallback((): void => {
    if (onAddProjectOverride) {
      onAddProjectOverride()
      return
    }
    openModal('add-repo')
  }, [onAddProjectOverride, openModal])
  const handleAddProjectEntryRequest = React.useCallback(
    (entryRequest: AddRepoDialogEntryRequest): void => {
      if (onAddProjectEntryRequest) {
        onAddProjectEntryRequest(entryRequest)
        return
      }
      openModal('add-repo', { entryRequest })
    },
    [onAddProjectEntryRequest, openModal]
  )
  const handleSetDefaultAgent = React.useCallback(
    (next: TuiAgent | 'blank' | null): void => {
      void updateSettings(buildDefaultAgentSettingsUpdate(next))
    },
    [updateSettings]
  )
  const handleNamePlainEnter = React.useCallback((): void => {
    const agentTrigger = composerRef?.current?.querySelector<HTMLElement>(
      '[data-agent-launch-picker-trigger="true"]'
    )
    agentTrigger?.focus()
  }, [composerRef])

  useContextualTour(
    'workspace-creation',
    projectOptions.length > 0 && Boolean(selectedProjectId),
    contextualTourSource ??
      (activeModal === 'new-workspace-composer'
        ? 'workspace_creation_modal'
        : 'workspace_creation_visible')
  )

  return (
    <div
      ref={setComposerNode}
      data-workspace-composer-root="true"
      data-sparse-preset-editing={sparseHasUnsavedChanges ? 'true' : undefined}
      onDragEnter={dragHandlers.onDragEnter}
      onDragLeave={dragHandlers.onDragLeave}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col gap-1 rounded-md transition',
        isFileDragOver &&
          props.selectedRepoPath &&
          selectedRepoExecutionHostId &&
          props.onNativeFileDrop &&
          'ring-2 ring-ring/30',
        containerClassName
      )}
    >
      <div className={cn('min-h-0 min-w-0 space-y-4 pt-3', contentClassName)}>
        <NewWorkspaceComposerProjectSection
          {...props}
          disabled={sparseHasUnsavedChanges}
          projectOptions={projectOptions}
          projectDescriptionId={projectDescriptionId}
          onAddProject={handleAddProject}
          onAddProjectEntryRequest={handleAddProjectEntryRequest}
          focusNameInput={focusNameInput}
        />
        <NewWorkspaceComposerNameSection {...props} onNamePlainEnter={handleNamePlainEnter} />
        <ComposerMemberBaseBranchesSection
          key={selectedProjectId ?? selectedRepoProjectId ?? repoId}
          projectId={selectedProjectId ?? selectedRepoProjectId}
          repoId={repoId}
          executionHostId={selectedRepoExecutionHostId}
        />
        <NewWorkspaceComposerAgentSection
          {...props}
          createDisabled={props.createDisabled || sparseHasUnsavedChanges}
          setupFailed={Boolean(
            import.meta.env.DEV && setupControlsEnabled && setupConfig && props.setupFailure
          )}
          defaultTuiAgent={defaultTuiAgent}
          handleSetDefaultAgent={handleSetDefaultAgent}
        />
        <NewWorkspaceComposerAdvancedSection
          {...props}
          onSparseDraftStateChange={setSparseDraftState}
          sparseDraftState={sparseDraftState}
          branchNameInputId={branchNameInputId}
          showSetupAgentStartupPolicy={showSetupAgentStartupPolicy}
          parentWorktreeId={parentWorktreeId}
          onParentWorktreeIdChange={onParentWorktreeIdChange}
          selectedRepoExecutionHostId={selectedRepoExecutionHostId}
          selectedRepoProjectId={selectedRepoProjectId}
          activeFolderWorkspaceId={activeFolderWorkspaceId}
        />
      </div>
      <div className="shrink-0 space-y-1 pt-2.5">
        <NewWorkspaceComposerFooter
          {...props}
          createDisabled={props.createDisabled || sparseHasUnsavedChanges}
          createDisabledReason={
            sparseHasUnsavedChanges
              ? t(
                  'auto.components.NewWorkspaceComposerCard.unsavedPresetCreateHint',
                  'Unsaved preset changes. Save or cancel in Advanced to create.'
                )
              : undefined
          }
          submitShortcutModifierLabel={getScreenSubmitModifierLabel()}
        />
      </div>
    </div>
  )
}
