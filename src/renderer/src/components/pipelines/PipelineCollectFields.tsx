import React, { useState } from 'react'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import type { PipelineCollectTrial } from '../../../../shared/pipelines/pipeline-records'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import type { PipelineDraft } from './pipeline-draft'
import { PipelineFormField, PipelineSelect } from './PipelineFormField'
import { PipelineTrustDialog } from './PipelineTrustDialog'

function canCollect({ manifest }: PipelineCapability): boolean {
  return manifest?.stages.includes('collect') ?? false
}

/** Which script brings the items in, what it needs, and a trial run that saves nothing. */
export function PipelineCollectFields({
  hostId,
  draft,
  root,
  capabilities,
  onChange,
  onCapabilitiesChanged
}: {
  hostId: ExecutionHostId
  draft: PipelineDraft
  root: string
  capabilities: readonly PipelineCapability[]
  onChange: (changes: Partial<PipelineDraft>) => void
  onCapabilitiesChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [trusting, setTrusting] = useState(false)
  const [trial, setTrial] = useState<PipelineCollectTrial | null>(null)
  const { busy, error, run } = usePipelineAction()
  const usable = capabilities.filter(canCollect)
  const broken = capabilities.filter((entry) => entry.error)
  const picked = usable.find((entry) => entry.manifest?.id === draft.capabilityId)
  const addSample = () =>
    run(async () => {
      const sample = await callPipelines(hostId, 'pipelines.addSample', {})
      await onCapabilitiesChanged()
      onChange({ capabilityId: sample.capabilityId, params: { file: sample.feedbackFile } })
    })
  const tryIt = () =>
    run(async () => {
      setTrial(null)
      const collect = { capabilityId: draft.capabilityId, params: draft.params }
      setTrial(await callPipelines(hostId, 'pipelines.tryCollect', { collect }))
    })
  const missing = picked?.manifest?.params.some(
    (param) => param.required && !draft.params[param.name]?.trim()
  )
  return (
    <>
      <PipelineFormField
        label={t('pipelines.form.source', 'Source')}
        hint={
          <>
            {t('pipelines.form.sourceHint', 'Scripts live in')}{' '}
            <span className="font-mono break-all select-text">{root}</span>
          </>
        }
      >
        {(id) => (
          <div className="flex flex-wrap items-center gap-2">
            {usable.length > 0 ? (
              <PipelineSelect
                id={id}
                value={draft.capabilityId}
                placeholder={t('pipelines.form.pickSource', 'Pick a script')}
                options={usable.flatMap(({ manifest }) =>
                  manifest ? [{ value: manifest.id, label: manifest.name }] : []
                )}
                onChange={(capabilityId) => {
                  setTrial(null)
                  onChange({ capabilityId, params: {} })
                }}
              />
            ) : (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void addSample()}>
                {t('pipelines.form.addSample', 'Add the sample script')}
              </Button>
            )}
            {picked && !picked.trusted ? (
              <Button variant="outline" size="sm" onClick={() => setTrusting(true)}>
                {t('pipelines.trust.review', 'Check the script')}
              </Button>
            ) : null}
          </div>
        )}
      </PipelineFormField>
      {picked?.manifest?.params.map((param) => (
        <PipelineFormField key={param.name} label={param.label ?? param.name}>
          {(id) => (
            <Input
              id={id}
              density="compact"
              value={draft.params[param.name] ?? ''}
              onChange={(event) =>
                onChange({ params: { ...draft.params, [param.name]: event.target.value } })
              }
            />
          )}
        </PipelineFormField>
      ))}
      {picked?.trusted ? (
        <div className="space-y-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || missing}
            onClick={() => void tryIt()}
          >
            {busy ? <LoadingSpinner className="size-3.5" /> : null}
            {t('pipelines.form.try', 'Try collecting')}
          </Button>
          {trial ? (
            <div className="rounded-md border border-border p-3 text-sm">
              <p>
                {t('pipelines.form.tried', '{{total}} items found. Nothing was saved.', {
                  total: trial.count
                })}
              </p>
              <ul className="mt-1.5 space-y-0.5 text-muted-foreground">
                {trial.items.map((item) => (
                  <li key={item.id} className="truncate">
                    {item.title ?? item.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {broken.map((entry) => (
        <p key={entry.folder} className="text-xs break-all text-muted-foreground">
          {entry.folder}: {entry.error}
        </p>
      ))}
      {error ? (
        <p role="alert" className="text-sm whitespace-pre-wrap text-destructive">
          {error}
        </p>
      ) : null}
      {trusting && picked ? (
        <PipelineTrustDialog
          hostId={hostId}
          capability={picked}
          onClose={() => setTrusting(false)}
          onTrusted={() => {
            setTrusting(false)
            void onCapabilitiesChanged()
          }}
        />
      ) : null}
    </>
  )
}
