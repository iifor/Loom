import React, { useMemo } from 'react'
import { FolderPlus } from 'lucide-react'
import type { AddRepoDialogEntryRequest } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { AddProjectMenu } from '@/components/sidebar/project-admission/menu/AddProjectMenu'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import ProjectCombobox from '@/components/new-workspace/project-selection/ProjectCombobox'
import type { ProjectComboboxAddProjectMenu } from '../project-selection/ProjectComboboxAddProjectOption'
import { openManageProjectsSettings } from '../type-ahead/manage-settings-navigation'
import { useTranslate } from '@/i18n/use-translate'
import { getSelectedNewWorkspaceProjectOptionId } from '@/lib/workspace/creation/new-workspace-project-options'
import type { NewWorkspaceComposerCardProps } from './new-workspace-composer-card-props'
import { EMPTY_PROJECT_OPTIONS } from './new-workspace-composer-card-props'

type NewWorkspaceComposerProjectSectionProps = Pick<
  NewWorkspaceComposerCardProps,
  | 'projectOptions'
  | 'selectedProjectId'
  | 'onProjectChange'
  | 'projectError'
  | 'showAddProjectButton'
  | 'projectLabel'
  | 'projectPlaceholder'
  | 'emptyProjectMessage'
  | 'selectedProjectHostSetupId'
  | 'selectedRepoExecutionHostId'
  | 'onManageProjects'
> & {
  disabled?: boolean
  projectDescriptionId: string
  onAddProject: () => void
  onAddProjectEntryRequest?: (request: AddRepoDialogEntryRequest) => void
  focusNameInput: () => void
}

export function NewWorkspaceComposerProjectSection({
  disabled = false,
  projectOptions = EMPTY_PROJECT_OPTIONS,
  selectedProjectId = null,
  selectedProjectHostSetupId,
  selectedRepoExecutionHostId,
  onProjectChange,
  projectError,
  showAddProjectButton = true,
  projectLabel,
  projectPlaceholder,
  emptyProjectMessage,
  projectDescriptionId,
  onAddProject,
  onAddProjectEntryRequest,
  focusNameInput,
  onManageProjects = openManageProjectsSettings
}: NewWorkspaceComposerProjectSectionProps): React.JSX.Element {
  const t = useTranslate()
  const addProjectLabel = t('auto.components.NewWorkspaceComposerCard.d6b0a96f32', 'Add project')
  const comboboxAddProjectMenu = useMemo<ProjectComboboxAddProjectMenu | undefined>(
    () => (onAddProjectEntryRequest ? { onOpenEntryRequest: onAddProjectEntryRequest } : undefined),
    [onAddProjectEntryRequest]
  )
  const selectedOptionId = getSelectedNewWorkspaceProjectOptionId(
    projectOptions,
    selectedProjectId,
    selectedProjectHostSetupId,
    selectedRepoExecutionHostId
  )
  return (
    <fieldset disabled={disabled} className="space-y-1">
      <div className="grid gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex h-5 items-center justify-between gap-2">
            <label className="text-xs font-medium text-muted-foreground">
              {projectLabel ?? t('auto.components.NewWorkspaceComposerCard.969a8bff66', 'Project')}
            </label>
            {showAddProjectButton ? (
              onAddProjectEntryRequest ? (
                <AddProjectMenu
                  side="bottom"
                  align="end"
                  tooltipLabel={addProjectLabel}
                  tooltipSide="top"
                  onOpenEntryRequest={onAddProjectEntryRequest}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-5 shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
                    aria-label={addProjectLabel}
                  >
                    <FolderPlus className="size-3" />
                  </Button>
                </AddProjectMenu>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={onAddProject}
                      className="size-5 shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
                      aria-label={addProjectLabel}
                    >
                      <FolderPlus className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={6}>
                    {addProjectLabel}
                  </TooltipContent>
                </Tooltip>
              )
            ) : null}
          </div>
          <div className="space-y-1" data-contextual-tour-target="workspace-creation-project">
            <ProjectCombobox
              options={projectOptions}
              value={selectedOptionId}
              onValueChange={onProjectChange}
              onValueSelected={focusNameInput}
              onAddProject={comboboxAddProjectMenu ? undefined : onAddProject}
              onManageProjects={() => {
                const selectedOption = projectOptions.find(
                  (option) => option.id === selectedOptionId
                )
                onManageProjects(
                  selectedOption?.kind === 'project' ? (selectedOption.repo?.id ?? null) : null
                )
              }}
              addProjectMenu={comboboxAddProjectMenu}
              placeholder={
                projectPlaceholder ??
                t('auto.components.NewWorkspaceComposerCard.dccd26d4e4', 'Choose project')
              }
              triggerClassName="h-9 w-full border-input text-sm focus:border-ring focus:ring-[3px] focus:ring-ring/50"
              invalid={Boolean(projectError)}
              describedBy={projectDescriptionId}
            />
            {projectError ? (
              <p id={projectDescriptionId} className="text-[11px] text-destructive">
                {projectError}
              </p>
            ) : projectOptions.length === 0 ? (
              <p id={projectDescriptionId} className="text-[11px] text-muted-foreground">
                {emptyProjectMessage ??
                  t(
                    'auto.components.NewWorkspaceComposerCard.addProjectBeforeWorkspace',
                    'Add a project before creating a workspace.'
                  )}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </fieldset>
  )
}
