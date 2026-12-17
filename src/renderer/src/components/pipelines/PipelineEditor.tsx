import React, { useCallback, useState } from 'react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PipelineSummary } from '../../../../shared/pipelines/pipeline-records'
import { getUiWeekdayNames } from '@/i18n/weekday-names'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callPipelines, usePipelineAction, usePipelineRead } from './pipeline-calls'
import { pipelineConfigOf, pipelineDraft, type PipelineDraft } from './pipeline-draft'
import { PipelineCollectFields } from './PipelineCollectFields'
import { PipelineDeliveryFields } from './PipelineDeliveryFields'
import { PipelineDiscussionFields } from './PipelineDiscussionFields'
import { PipelineFormField, PipelineFormSection, PipelineSelect } from './PipelineFormField'
import { PipelineReleaseFields } from './PipelineReleaseFields'

export function PipelineEditor({
  hostId,
  pipeline,
  onSaved,
  onCancel
}: {
  hostId: ExecutionHostId
  pipeline: PipelineSummary | null
  onSaved: (pipelineId: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [draft, setDraft] = useState(() => pipelineDraft(pipeline?.config ?? null))
  const load = useCallback(() => callPipelines(hostId, 'pipelines.capabilities', {}), [hostId])
  const { value: listed, error: listError, reload } = usePipelineRead(load, hostId)
  const { busy, error, run } = usePipelineAction()
  const change = useCallback(
    (changes: Partial<PipelineDraft>) => setDraft((last) => ({ ...last, ...changes })),
    []
  )
  const config = pipelineConfigOf(draft)
  const save = async (): Promise<void> => {
    if (!config) {
      return
    }
    await run(async () => {
      const saved = pipeline
        ? await callPipelines(hostId, 'pipelines.update', { pipelineId: pipeline.id, config })
        : await callPipelines(hostId, 'pipelines.create', { config })
      onSaved(saved.pipeline.id)
    })
  }
  const timed = draft.repeat !== 'manual' && draft.repeat !== 'custom'
  const problem = error ?? listError
  return (
    <form
      className="mx-auto w-full max-w-[720px] space-y-8 px-(--rail-page-gutter) py-6"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <PipelineFormSection title={t('pipelines.form.scenario', 'Scenario')}>
        <PipelineFormField label={t('pipelines.form.name', 'Name')}>
          {(id) => (
            <Input
              id={id}
              autoFocus={!pipeline}
              density="compact"
              maxLength={60}
              value={draft.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </PipelineFormField>
        <PipelineFormField
          label={t('pipelines.form.goal', 'Goal and background')}
          hint={t(
            'pipelines.form.goalHint',
            'Every discussion reads this: what it is, who it is for, what matters and what to leave alone.'
          )}
        >
          {(id) => (
            <Textarea
              id={id}
              rows={4}
              maxLength={8_000}
              value={draft.goal}
              onChange={(event) => change({ goal: event.target.value })}
            />
          )}
        </PipelineFormField>
      </PipelineFormSection>
      <PipelineFormSection title={t('pipelines.form.collect', 'Collect')}>
        <PipelineFormField label={t('pipelines.form.when', 'When')}>
          {(id) => (
            <div className="flex flex-wrap items-center gap-2">
              <PipelineSelect
                id={id}
                value={draft.repeat}
                options={[
                  { value: 'manual', label: t('pipelines.schedule.manual', 'Run by hand') },
                  { value: 'daily', label: t('pipelines.schedule.daily', 'Every day') },
                  { value: 'weekdays', label: t('pipelines.schedule.weekdays', 'Weekdays') },
                  { value: 'weekly', label: t('pipelines.schedule.weekly', 'Every week') },
                  ...(draft.customSchedule
                    ? [{ value: 'custom', label: draft.customSchedule }]
                    : [])
                ]}
                onChange={(value) =>
                  change({
                    repeat:
                      value === 'daily' ||
                      value === 'weekdays' ||
                      value === 'weekly' ||
                      value === 'custom'
                        ? value
                        : 'manual'
                  })
                }
              />
              {draft.repeat === 'weekly' ? (
                <PipelineSelect
                  label={t('pipelines.schedule.day', 'Day')}
                  value={String(draft.dayOfWeek)}
                  options={getUiWeekdayNames(intlLocale).map((label, day) => ({
                    value: String(day),
                    label
                  }))}
                  onChange={(day) => change({ dayOfWeek: Number(day) })}
                />
              ) : null}
              {timed ? (
                <Input
                  type="time"
                  density="compact"
                  className="w-32"
                  aria-label={t('pipelines.schedule.time', 'Time')}
                  value={draft.time}
                  onChange={(event) => change({ time: event.target.value })}
                />
              ) : null}
            </div>
          )}
        </PipelineFormField>
        <PipelineFormField
          label={t('pipelines.form.minNew', 'New items to start a discussion')}
          hint={t(
            'pipelines.form.minNewHint',
            'Fewer than this wait for the next time. An item is discussed once.'
          )}
        >
          {(id) => (
            <Input
              id={id}
              type="number"
              min={1}
              max={1_000}
              density="compact"
              className="w-24"
              value={draft.minNewItems}
              onChange={(event) => change({ minNewItems: event.target.value })}
            />
          )}
        </PipelineFormField>
        {listed ? (
          <PipelineCollectFields
            hostId={hostId}
            draft={draft}
            root={listed.root}
            capabilities={listed.capabilities}
            onChange={change}
            onCapabilitiesChanged={reload}
          />
        ) : null}
      </PipelineFormSection>
      <PipelineFormSection title={t('pipelines.form.discuss', 'Discuss')}>
        <PipelineDiscussionFields hostId={hostId} draft={draft} onChange={change} />
      </PipelineFormSection>
      <PipelineFormSection title={t('pipelines.stage.deliver', 'Carry out')}>
        <PipelineDeliveryFields
          hostId={hostId}
          draft={draft}
          capabilities={listed?.capabilities ?? []}
          onChange={change}
          onCapabilitiesChanged={reload}
        />
      </PipelineFormSection>
      {draft.delivers ? (
        <PipelineFormSection title={t('pipelines.stage.release', 'Release')}>
          <PipelineReleaseFields
            hostId={hostId}
            release={draft.release}
            capabilities={listed?.capabilities ?? []}
            onChange={(changes) =>
              setDraft((last) => ({ ...last, release: { ...last.release, ...changes } }))
            }
            onCapabilitiesChanged={reload}
          />
        </PipelineFormSection>
      ) : null}
      <div className="space-y-2">
        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" disabled={busy || !config}>
            {t('pipelines.action.save', 'Save')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t('pipelines.action.cancel', 'Cancel')}
          </Button>
          {pipeline ? (
            <span className="text-xs text-muted-foreground">
              {t(
                'pipelines.form.nextRound',
                'Changes apply from the next round, release settings from the next release.'
              )}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  )
}
