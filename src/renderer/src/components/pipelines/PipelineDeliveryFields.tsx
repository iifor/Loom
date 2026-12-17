import React, { useMemo, useState } from 'react'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { readCollaborationFlows } from '@/lib/orchestration/collaboration-flows'
import { useAppStore } from '@/store'
import type { PipelineDraft } from './pipeline-draft'
import { PipelineFormField, PipelineSelect } from './PipelineFormField'
import { PipelineTrustDialog } from './PipelineTrustDialog'

// Radix selects take no empty value.
const NEW_FOLDER = 'new-folder'
const DEFAULT_FLOW = 'default-flow'

/** What happens to a confirmed requirement: nothing, or where, how and how long it is worked on. */
export function PipelineDeliveryFields({
  hostId,
  draft,
  capabilities,
  onChange,
  onCapabilitiesChanged
}: {
  hostId: ExecutionHostId
  draft: PipelineDraft
  capabilities: readonly PipelineCapability[]
  onChange: (changes: Partial<PipelineDraft>) => void
  onCapabilitiesChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const storedFlows = useAppStore((s) => s.settings?.collaborationFlows)
  const { flows, defaultFlow } = useMemo(() => readCollaborationFlows(storedFlows), [storedFlows])
  const [trusting, setTrusting] = useState<PipelineCapability | null>(null)
  const projects = repos.filter((repo) => getRepoExecutionHostId(repo) === hostId)
  const tools = capabilities.filter((entry) => entry.manifest?.stages.includes('deliver'))
  const stageNames = (flow: (typeof flows)[number]): string =>
    flow.stages.map((stage) => stage.name).join(' → ')
  return (
    <>
      <PipelineFormField
        label={t('pipelines.form.afterConfirm', 'After you confirm a requirement')}
      >
        {(id) => (
          <PipelineSelect
            id={id}
            value={draft.delivers ? 'on' : 'off'}
            options={[
              { value: 'off', label: t('pipelines.form.deliverOff', 'You arrange the work') },
              { value: 'on', label: t('pipelines.form.deliverOn', 'Start the work right away') }
            ]}
            onChange={(value) => onChange({ delivers: value === 'on' })}
          />
        )}
      </PipelineFormField>
      {draft.delivers ? (
        <>
          <PipelineFormField
            label={t('pipelines.form.place', 'Where')}
            hint={
              draft.projectId
                ? t(
                    'pipelines.form.projectHint',
                    'Each requirement gets a new workspace of this project. Agents are told not to push or merge.'
                  )
                : t(
                    'pipelines.form.folderHint',
                    'For results that are files, not changes to a project.'
                  )
            }
          >
            {(id) => (
              <PipelineSelect
                id={id}
                value={draft.projectId ?? NEW_FOLDER}
                options={[
                  {
                    value: NEW_FOLDER,
                    label: t('pipelines.form.newFolder', 'A new folder each time')
                  },
                  ...projects.map((repo) => ({ value: repo.id, label: repo.displayName }))
                ]}
                onChange={(value) => onChange({ projectId: value === NEW_FOLDER ? null : value })}
              />
            )}
          </PipelineFormField>
          <PipelineFormField
            label={t('pipelines.form.flow', 'Collaboration flow')}
            hint={t(
              'pipelines.form.flowHint',
              'Claude leads and gives each stage to its agent. Edit flows in Settings > Orchestration.'
            )}
          >
            {(id) => (
              <PipelineSelect
                id={id}
                value={draft.flowId ?? DEFAULT_FLOW}
                options={[
                  {
                    value: DEFAULT_FLOW,
                    label: t('pipelines.form.defaultFlow', 'Default: {{flow}} ({{stages}})', {
                      flow: defaultFlow.name,
                      stages: stageNames(defaultFlow)
                    })
                  },
                  ...flows.map((flow) => ({
                    value: flow.id,
                    label: `${flow.name} (${stageNames(flow)})`
                  }))
                ]}
                onChange={(value) => onChange({ flowId: value === DEFAULT_FLOW ? null : value })}
              />
            )}
          </PipelineFormField>
          {tools.length > 0 ? (
            <fieldset className="space-y-1.5">
              <legend className="text-sm">
                {t('pipelines.form.tools', 'Scripts and skills it may use')}
              </legend>
              {tools.map((tool) => {
                const { manifest } = tool
                return manifest ? (
                  <div key={manifest.id} className="flex items-center gap-2 text-sm">
                    <label className="flex min-w-0 items-center gap-2">
                      <Checkbox
                        checked={draft.toolIds.includes(manifest.id)}
                        onCheckedChange={(on) =>
                          onChange({
                            toolIds:
                              on === true
                                ? [...draft.toolIds, manifest.id]
                                : draft.toolIds.filter((id) => id !== manifest.id)
                          })
                        }
                      />
                      <span className="truncate">{manifest.name}</span>
                    </label>
                    {tool.trusted ? null : (
                      <Button variant="outline" size="xs" onClick={() => setTrusting(tool)}>
                        {t('pipelines.trust.review', 'Check the script')}
                      </Button>
                    )}
                  </div>
                ) : null
              })}
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-6">
            <PipelineFormField label={t('pipelines.form.maxSendBacks', 'Send-backs per check')}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={9}
                  density="compact"
                  className="w-24"
                  value={draft.maxSendBacks}
                  onChange={(event) => onChange({ maxSendBacks: event.target.value })}
                />
              )}
            </PipelineFormField>
            <PipelineFormField label={t('pipelines.form.maxHours', 'Hours at most')}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={24}
                  density="compact"
                  className="w-24"
                  value={draft.maxHours}
                  onChange={(event) => onChange({ maxHours: event.target.value })}
                />
              )}
            </PipelineFormField>
          </div>
        </>
      ) : null}
      {trusting ? (
        <PipelineTrustDialog
          hostId={hostId}
          capability={trusting}
          onClose={() => setTrusting(null)}
          onTrusted={() => {
            setTrusting(null)
            void onCapabilitiesChanged()
          }}
        />
      ) : null}
    </>
  )
}
