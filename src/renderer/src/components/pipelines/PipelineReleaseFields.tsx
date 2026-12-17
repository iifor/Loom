import React from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PipelineCapability,
  PipelineCapabilityManifest
} from '../../../../shared/pipelines/pipeline-capability'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction } from './pipeline-calls'
import type { PipelineReleaseDraft } from './pipeline-release-draft'
import { PipelineCapabilityField } from './PipelineCapabilityField'
import { PipelineFormField, PipelineSelect } from './PipelineFormField'

// Not valid capability ids, so they can't clash with one. Radix selects take no empty value.
const NONE = ':none'
const BROWSER = ':browser'

const deploys = ({ kind, effect }: PipelineCapabilityManifest): boolean =>
  kind === 'script' && effect === 'live'
const looks = ({ effect, credentials }: PipelineCapabilityManifest): boolean =>
  effect === 'read' && credentials.length === 0

/** What happens once a result is ready: nothing, or how it goes live and how that is checked. */
export function PipelineReleaseFields({
  hostId,
  release,
  capabilities,
  onChange,
  onCapabilitiesChanged
}: {
  hostId: ExecutionHostId
  release: PipelineReleaseDraft
  capabilities: readonly PipelineCapability[]
  onChange: (changes: Partial<PipelineReleaseDraft>) => void
  onCapabilitiesChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { busy, error, run } = usePipelineAction()
  const able = (can: (manifest: PipelineCapabilityManifest) => boolean) =>
    capabilities.filter(
      ({ manifest }) => manifest?.stages.includes('release') === true && can(manifest)
    )
  const deployers = able(deploys)
  const deployer = deployers.find(({ manifest }) => manifest?.id === release.deploy.id)
  const previews = Boolean(deployer?.manifest?.prepare)
  const canRollBack = Boolean(deployer?.manifest?.rollback)
  const addSample = () =>
    run(async () => {
      const { capabilityId } = await callPipelines(hostId, 'pipelines.addReleaseSample', {})
      await onCapabilitiesChanged()
      onChange({ deploy: { id: capabilityId, params: {} } })
    })
  const common = { hostId, onCapabilitiesChanged }
  return (
    <>
      <PipelineFormField label={t('pipelines.release.form.when', 'When a result is ready')}>
        {(id) => (
          <PipelineSelect
            id={id}
            value={release.on ? 'on' : 'off'}
            options={[
              { value: 'off', label: t('pipelines.release.form.off', 'You release it yourself') },
              { value: 'on', label: t('pipelines.release.form.on', 'Release it after you approve') }
            ]}
            onChange={(value) => onChange({ on: value === 'on' })}
          />
        )}
      </PipelineFormField>
      {release.on ? (
        <>
          <PipelineCapabilityField
            {...common}
            label={t('pipelines.release.form.check', 'Check before releasing')}
            hint={t(
              'pipelines.release.form.checkHint',
              'Runs before you are asked. Loom also looks for changes to stored data in the code and lists them for you.'
            )}
            value={release.check.id || NONE}
            params={release.check.params}
            extra={[
              { value: NONE, label: t('pipelines.release.form.loomOnly', 'Only Loom’s own') }
            ]}
            capabilities={able((manifest) => looks(manifest) && manifest.kind === 'script')}
            onPick={(id) => onChange({ check: { id: id === NONE ? '' : id, params: {} } })}
            onParams={(params) => onChange({ check: { ...release.check, params } })}
          />
          {deployers.length > 0 ? (
            <PipelineCapabilityField
              {...common}
              label={t('pipelines.release.form.deploy', 'Release with')}
              hint={
                deployer
                  ? canRollBack
                    ? previews
                      ? t(
                          'pipelines.release.form.previews',
                          'Makes a preview first and asks you every time. What you approved goes live as it is. If something that worked before then fails, the last version is put back and you are told.'
                        )
                      : t(
                          'pipelines.release.form.rollsBack',
                          'Changes what is live, so it asks you every time. If the check afterwards fails, it puts the last version back and tells you.'
                        )
                    : t(
                        'pipelines.release.form.noRollback',
                        'Changes what is live, so it asks you every time. This script has no way back: if the check afterwards fails, Loom tells you and you decide.'
                      )
                  : undefined
              }
              placeholder={t('pipelines.form.pickSource', 'Pick a script')}
              value={release.deploy.id}
              params={release.deploy.params}
              capabilities={deployers}
              onPick={(id) => onChange({ deploy: { id, params: {} } })}
              onParams={(params) => onChange({ deploy: { ...release.deploy, params } })}
            />
          ) : (
            <div className="space-y-1.5">
              <p className="text-sm">{t('pipelines.release.form.deploy', 'Release with')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void addSample()}
              >
                {t('pipelines.release.form.addSample', 'Add a sample that publishes to a folder')}
              </Button>
            </div>
          )}
          <PipelineCapabilityField
            {...common}
            label={t('pipelines.release.form.verify', 'Check after releasing')}
            value={
              release.verify === 'capability'
                ? release.verifyStep.id
                : release.verify === 'browser'
                  ? BROWSER
                  : NONE
            }
            params={release.verifyStep.params}
            extra={[
              { value: NONE, label: t('pipelines.release.form.noVerify', 'None') },
              { value: BROWSER, label: t('pipelines.release.form.browser', 'Test it in ego lite') }
            ]}
            capabilities={able(looks)}
            onPick={(id) =>
              onChange(
                id === NONE || id === BROWSER
                  ? { verify: id === NONE ? 'none' : 'browser' }
                  : { verify: 'capability', verifyStep: { id, params: {} } }
              )
            }
            onParams={(params) => onChange({ verifyStep: { ...release.verifyStep, params } })}
          />
          {release.verify === 'browser' ? (
            <>
              <PipelineFormField label={t('pipelines.release.form.url', 'Address to open')}>
                {(id) => (
                  <Input
                    id={id}
                    type="url"
                    density="compact"
                    value={release.url}
                    onChange={(event) => onChange({ url: event.target.value })}
                  />
                )}
              </PipelineFormField>
              <PipelineFormField
                label={t('pipelines.release.form.steps', 'What to try there')}
                hint={t(
                  'pipelines.release.form.stepsHint',
                  'Needs ego lite on the computer that runs this. Claude follows these steps on the preview, next to what is live, and once more after every release.'
                )}
              >
                {(id) => (
                  <Textarea
                    id={id}
                    rows={3}
                    maxLength={4_000}
                    value={release.steps}
                    onChange={(event) => onChange({ steps: event.target.value })}
                  />
                )}
              </PipelineFormField>
            </>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}
