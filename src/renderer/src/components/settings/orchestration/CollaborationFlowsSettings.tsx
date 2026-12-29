import { useState } from 'react'
import { ChevronDown, ChevronRight, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { CollaborationFlow } from '../../../../../shared/orchestration/collaboration-flow'
import { readCollaborationFlows, stageAgentLabel } from '@/lib/orchestration/collaboration-flows'
import { defaultCoordinatorInstructions } from '@/lib/orchestration/collaboration-prompt'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { CollaborationCapabilityRoutingSettings } from './CollaborationCapabilityRoutingSettings'
import { CollaborationFlowEditorDialog } from './CollaborationFlowEditorDialog'
import {
  copyCollaborationFlow,
  deleteFlow,
  materializeFlowSettings,
  missingBuiltInFlows,
  newCollaborationFlow,
  upsertFlow
} from './collaboration-flow-edits'

type Props = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

function IconButton(props: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  )
}

/** Multi-agent collaboration settings: capability routing first, with optional presets and advanced instructions collapsed by default. */
export function CollaborationFlowsSettings({ settings, updateSettings }: Props): React.JSX.Element {
  const t = useTranslate()
  const choice = readCollaborationFlows(settings.collaborationFlows)
  const [editing, setEditing] = useState<CollaborationFlow | null>(null)
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [instructions, setInstructions] = useState(
    choice.coordinatorInstructions ?? defaultCoordinatorInstructions()
  )
  const save = (
    edit: (
      current: ReturnType<typeof materializeFlowSettings>
    ) => ReturnType<typeof materializeFlowSettings>
  ) =>
    void updateSettings({
      collaborationFlows: edit(materializeFlowSettings(settings.collaborationFlows))
    })
  const instructionsChanged =
    instructions.trim() !==
    (choice.coordinatorInstructions ?? defaultCoordinatorInstructions()).trim()

  return (
    <>
      <CollaborationCapabilityRoutingSettings
        overrides={choice.capabilityRouting}
        customCapabilities={choice.customCapabilities}
        onChange={({ capabilityRouting, customCapabilities }) =>
          save((current) => ({ ...current, capabilityRouting, customCapabilities }))
        }
      />

      <SettingsGroup
        title={t('orchestration.flow.presetsTitle', 'Optional workflow presets')}
        description={t(
          'orchestration.flow.presetsDescription',
          'Dynamic planning is used by default. Expand here only if you want reusable fixed-stage templates.'
        )}
        action={
          <div className="flex items-center gap-1.5">
            {presetsOpen ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditing(newCollaborationFlow())}
              >
                <Plus />
                {t('orchestration.flow.new', 'New flow')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPresetsOpen((open) => !open)}
            >
              {presetsOpen ? (
                <ChevronDown className="size-3.5" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5" aria-hidden />
              )}
              {presetsOpen
                ? t('orchestration.flow.collapse', 'Collapse')
                : t('orchestration.flow.expandPresets', 'Manage ({{count}})', {
                    count: choice.flows.length
                  })}
            </Button>
          </div>
        }
      >
        {presetsOpen ? (
          <ul className="divide-y divide-border">
            {choice.flows.map((flow) => (
              <li key={flow.id} className="flex items-center gap-3 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium">{flow.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {flow.stages
                      .map((stage) => `${stage.name} · ${stageAgentLabel(stage.agent)}`)
                      .join(' → ')}
                  </span>
                </div>
                <IconButton
                  label={t('orchestration.flow.edit', 'Edit')}
                  onClick={() => setEditing(flow)}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  label={t('orchestration.flow.copy', 'Copy')}
                  onClick={() =>
                    save((current) => upsertFlow(current, copyCollaborationFlow(flow)))
                  }
                >
                  <Copy />
                </IconButton>
                <IconButton
                  label={t('orchestration.flow.delete', 'Delete')}
                  disabled={choice.flows.length === 1}
                  onClick={() => save((current) => deleteFlow(current, flow.id))}
                >
                  <Trash2 />
                </IconButton>
              </li>
            ))}
            {missingBuiltInFlows(choice.flows).map((flow) => (
              <li key={flow.id} className="flex items-center gap-3 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-muted-foreground">
                  <span className="text-sm font-medium">{flow.name}</span>
                  <span className="truncate text-xs">{flow.description}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => save((current) => upsertFlow(current, flow))}
                >
                  <Plus />
                  {t('orchestration.flow.addBuiltIn', 'Add')}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </SettingsGroup>

      <SettingsGroup
        title={t('orchestration.flow.instructionsTitle', 'Coordinator instructions')}
        description={
          choice.coordinatorInstructions
            ? t(
                'orchestration.flow.instructionsCustomSummary',
                'Using custom coordinator instructions. Expand to edit or restore the built-in default.'
              )
            : t(
                'orchestration.flow.instructionsDefaultSummary',
                'Using built-in dynamic planning instructions. Usually no changes are needed.'
              )
        }
        action={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setInstructionsOpen((open) => !open)}
          >
            {instructionsOpen ? (
              <ChevronDown className="size-3.5" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden />
            )}
            {instructionsOpen
              ? t('orchestration.flow.collapse', 'Collapse')
              : t('orchestration.flow.edit', 'Edit')}
          </Button>
        }
      >
        {instructionsOpen ? (
          <div className="flex flex-col gap-2 py-3">
            <Textarea
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              rows={10}
              className="text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!choice.coordinatorInstructions}
                onClick={() => {
                  setInstructions(defaultCoordinatorInstructions())
                  save((current) => ({ ...current, coordinatorInstructions: undefined }))
                }}
              >
                {t('orchestration.flow.resetInstructions', 'Restore default')}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!instructionsChanged || !instructions.trim()}
                onClick={() =>
                  save((current) => ({ ...current, coordinatorInstructions: instructions.trim() }))
                }
              >
                {t('orchestration.flow.saveInstructions', 'Save instructions')}
              </Button>
            </div>
          </div>
        ) : null}
      </SettingsGroup>

      {editing ? (
        <CollaborationFlowEditorDialog
          flow={editing}
          onClose={() => setEditing(null)}
          onSave={(flow) => {
            save((current) => upsertFlow(current, flow))
            setEditing(null)
          }}
        />
      ) : null}
    </>
  )
}
