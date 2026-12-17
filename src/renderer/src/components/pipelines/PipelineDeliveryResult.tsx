import React, { useState } from 'react'
import { CircleCheck, CircleHelp, CircleX } from 'lucide-react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PipelineCriterionOutcome,
  PipelineDeliveryResult as Result
} from '../../../../shared/pipelines/pipeline-delivery'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { isPipelineImage, PipelineFileButton, PipelineFileThumbnail } from './PipelineDeliveryFile'

const THUMBNAILS_MAX = 4
const FILES_SHOWN = 8

function ChangedFiles({ files }: { files: NonNullable<Result['code']>['files'] }) {
  const t = useTranslate()
  const [all, setAll] = useState(false)
  return (
    <>
      <ul className="space-y-0.5 text-sm">
        {(all ? files : files.slice(0, FILES_SHOWN)).map((file) => (
          <li key={file.path} className="flex items-baseline gap-3">
            <span className="min-w-0 truncate font-mono text-xs">{file.path}</span>
            {file.added === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                +{file.added} −{file.deleted}
              </span>
            )}
          </li>
        ))}
      </ul>
      {files.length > FILES_SHOWN && !all ? (
        <Button variant="ghost-muted" size="xs" onClick={() => setAll(true)}>
          {t('pipelines.result.allFiles', 'Show all {{total}} files', { total: files.length })}
        </Button>
      ) : null}
    </>
  )
}

/** Read out where it decides something; an unchecked one is said in words beside it. */
export function OutcomeIcon({ outcome }: { outcome: PipelineCriterionOutcome }) {
  const t = useTranslate()
  if (outcome === 'unchecked') {
    return <CircleHelp aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
  }
  return outcome === 'passed' ? (
    <CircleCheck
      className="mt-0.5 size-4 shrink-0 text-status-success"
      aria-label={t('pipelines.result.passed', 'Passed')}
    />
  ) : (
    <CircleX
      className="mt-0.5 size-4 shrink-0 text-destructive"
      aria-label={t('pipelines.result.notPassed', 'Not passed')}
    />
  )
}

/** What came of the work: pictures, what each criterion rests on, and what was made. */
export function PipelineDeliveryResult({
  hostId,
  deliveryId,
  result,
  acceptance
}: {
  hostId: ExecutionHostId
  deliveryId: string
  result: Result
  /** The requirement's criteria, which the result answers by position. */
  acceptance: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const source = { hostId, deliveryId }
  const passed = result.acceptance.filter((entry) => entry.outcome === 'passed').length
  const pictures = [...result.files, ...result.evidence]
    .filter(isPipelineImage)
    .filter((file, index, all) => all.findIndex((other) => other.sha256 === file.sha256) === index)
    .slice(0, THUMBNAILS_MAX)
  return (
    <div className="space-y-6">
      <p className="text-sm whitespace-pre-wrap select-text">{result.summary}</p>
      {pictures.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 @min-[40rem]/rail-page:grid-cols-4">
          {pictures.map((file) => (
            <PipelineFileThumbnail
              key={file.sha256}
              {...source}
              file={file}
              whole={result.files.includes(file)}
            />
          ))}
        </ul>
      ) : null}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">
          {t('pipelines.result.acceptance', 'Acceptance: {{passed}} of {{total}} passed', {
            passed,
            total: result.acceptance.length
          })}
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {result.acceptance.map((entry) => (
            <li key={entry.criterion} className="flex gap-2.5 px-3 py-2.5 text-sm">
              <OutcomeIcon outcome={entry.outcome} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="[overflow-wrap:anywhere]">{acceptance[entry.criterion - 1]}</p>
                {entry.outcome === 'unchecked' ? (
                  <p className="text-xs font-medium">
                    {t('pipelines.result.unchecked', 'Check this one yourself')}
                  </p>
                ) : null}
                {entry.note ? (
                  <p className="text-xs whitespace-pre-wrap text-muted-foreground">{entry.note}</p>
                ) : null}
                {entry.evidence.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {entry.evidence.map((at) => (
                      <PipelineFileButton key={at} {...source} file={result.evidence[at]} />
                    ))}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {result.sendBacks > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('pipelines.result.sendBacks', 'Checks sent the work back {{times}} times.', {
              times: result.sendBacks
            })}
          </p>
        ) : null}
      </section>
      {result.files.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('pipelines.result.files', 'Files')}</h2>
          <div className="flex flex-wrap gap-1.5">
            {result.files.map((file) => (
              <PipelineFileButton key={file.path} {...source} file={file} />
            ))}
          </div>
        </section>
      ) : null}
      {result.code ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">
            {t('pipelines.result.code', 'Code changes')}{' '}
            <span className="font-mono text-xs font-normal text-muted-foreground select-text">
              {[result.code.branch, result.code.commit.slice(0, 8)].filter(Boolean).join(' · ')}
            </span>
          </h2>
          <ChangedFiles files={result.code.files} />
        </section>
      ) : null}
      {result.risks.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('pipelines.result.risks', 'Watch out for')}</h2>
          <ul className="list-disc space-y-0.5 pl-4 text-sm">
            {[...new Set(result.risks)].map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
