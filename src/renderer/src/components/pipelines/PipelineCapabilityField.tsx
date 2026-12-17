import React, { useState } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineCapability } from '../../../../shared/pipelines/pipeline-capability'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import { PipelineFormField, PipelineSelect } from './PipelineFormField'
import { PipelineTrustDialog } from './PipelineTrustDialog'

/** One credential a script needs: typed here once, kept on the computer that runs it, never shown. */
function CredentialField({
  hostId,
  capability,
  name,
  onSaved
}: {
  hostId: ExecutionHostId
  capability: PipelineCapability
  name: string
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState('')
  const [replacing, setReplacing] = useState(false)
  const { busy, error, run } = usePipelineAction()
  const capabilityId = capability.manifest?.id ?? ''
  const save = (next: string | null) =>
    run(async () => {
      await callPipelines(hostId, 'pipelines.setCredential', { capabilityId, name, value: next })
      setValue('')
      setReplacing(false)
      await onSaved()
    })
  return (
    <PipelineFormField
      label={name}
      hint={
        capability.manifest?.effect === 'live'
          ? t(
              'pipelines.credential.hint',
              'Encrypted on the computer that runs it. Only the release script gets it, after you approve a release.'
            )
          : t(
              'pipelines.credential.collectHint',
              'Encrypted on the computer that runs it. Only this script gets it, each time it collects.'
            )
      }
    >
      {(id) => (
        <div className="space-y-1.5">
          {capability.savedCredentials.includes(name) && !replacing ? (
            <div id={id} className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">
                {t('pipelines.credential.saved', 'Saved')}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => setReplacing(true)}
              >
                {t('pipelines.credential.replace', 'Replace')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={() => void save(null)}
              >
                {t('pipelines.credential.forget', 'Remove')}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Input
                id={id}
                type="password"
                autoComplete="off"
                density="compact"
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || value === ''}
                onClick={() => void save(value)}
              >
                {t('pipelines.credential.save', 'Save it')}
              </Button>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </PipelineFormField>
  )
}

/** Picks a script or skill for a step, with what it needs before it can run. `extra` choices come first. */
export function PipelineCapabilityField({
  hostId,
  label,
  hint,
  placeholder,
  value,
  params,
  extra,
  capabilities,
  onPick,
  onParams,
  onCapabilitiesChanged
}: {
  hostId: ExecutionHostId
  label: string
  hint?: React.ReactNode
  placeholder?: string
  value: string
  params: Record<string, string>
  extra?: readonly { value: string; label: string }[]
  capabilities: readonly PipelineCapability[]
  onPick: (value: string) => void
  onParams: (params: Record<string, string>) => void
  onCapabilitiesChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [trusting, setTrusting] = useState(false)
  const picked = capabilities.find((entry) => entry.manifest?.id === value)
  return (
    <>
      <PipelineFormField label={label} hint={hint}>
        {(id) => (
          <div className="flex flex-wrap items-center gap-2">
            <PipelineSelect
              id={id}
              value={value}
              placeholder={placeholder}
              options={[
                ...(extra ?? []),
                ...capabilities.flatMap(({ manifest }) =>
                  manifest ? [{ value: manifest.id, label: manifest.name }] : []
                )
              ]}
              onChange={onPick}
            />
            {picked && !picked.trusted ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setTrusting(true)}>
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
              value={params[param.name] ?? ''}
              onChange={(event) => onParams({ ...params, [param.name]: event.target.value })}
            />
          )}
        </PipelineFormField>
      ))}
      {picked?.manifest?.credentials.map((name) => (
        <CredentialField
          key={name}
          hostId={hostId}
          capability={picked}
          name={name}
          onSaved={onCapabilitiesChanged}
        />
      ))}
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
