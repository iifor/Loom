import React from 'react'
import { TriangleAlert } from 'lucide-react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PipelineReleaseRisk,
  PipelineReleaseVerdict
} from '../../../../shared/pipelines/pipeline-release'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { isPipelineImage, PipelineFileButton, PipelineFileThumbnail } from './PipelineDeliveryFile'
import { OutcomeIcon } from './PipelineDeliveryResult'

function liveRisk(
  { reason, last }: Extract<PipelineReleaseRisk, { from: 'live' }>,
  t: Translate
): string {
  const commit = last?.slice(0, 12) ?? ''
  switch (reason) {
    case 'unknown':
      return t(
        'pipelines.release.liveUnknown',
        'What is live does not say which commit it is, so Loom can’t tell whether releasing this undoes something.'
      )
    case 'missing':
      return t(
        'pipelines.release.liveMissing',
        'What is live comes from a commit this project does not have, so releasing this may undo it.'
      )
    case 'moved':
      return t(
        'pipelines.release.liveMoved',
        'What is live no longer has Loom’s last release ({{commit}}). Releasing this brings that back too.',
        { commit }
      )
  }
}

/** Everything that needs its owner's own yes. */
export function Risks({ risks }: { risks: readonly PipelineReleaseRisk[] }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <TriangleAlert className="size-4 shrink-0" />
        {t('pipelines.release.risks', 'Releasing this needs your yes to')}
      </p>
      <ul className="space-y-3">
        {risks.map((risk) => (
          <li key={JSON.stringify(risk)} className="space-y-1 text-sm">
            {risk.from === 'script' ? (
              <>
                <p>{risk.title}</p>
                {risk.detail ? (
                  <p className="whitespace-pre-wrap text-muted-foreground">{risk.detail}</p>
                ) : null}
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {risk.undo
                    ? t('pipelines.release.undo', 'To undo: {{how}}', { how: risk.undo })
                    : t('pipelines.release.noUndo', 'The check does not say how to undo it.')}
                </p>
              </>
            ) : risk.from === 'live' ? (
              <>
                <p>{liveRisk(risk, t)}</p>
                <p className="whitespace-pre-wrap text-muted-foreground">{risk.summary}</p>
              </>
            ) : (
              <>
                <p>{t('pipelines.release.foundByLoom', 'Loom found this in the code changes')}</p>
                <pre className="scrollbar-sleek max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted-foreground select-text">
                  {risk.found.join('\n')}
                </pre>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One look around a release, with what each check found. */
export function Verdict({
  title,
  hostId,
  deliveryId,
  verdict
}: {
  title: string
  hostId: ExecutionHostId
  deliveryId: string
  verdict: PipelineReleaseVerdict
}): React.JSX.Element {
  const t = useTranslate()
  const source = { hostId, deliveryId }
  const pictures = verdict.evidence.filter(isPipelineImage).slice(0, 4)
  const others = verdict.evidence.filter((file) => !pictures.includes(file))
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {verdict.summary ? (
        <p className="text-sm whitespace-pre-wrap select-text">{verdict.summary}</p>
      ) : null}
      {verdict.checks.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {verdict.checks.map((check) => (
            <li key={JSON.stringify(check)} className="flex gap-2.5 px-3 py-2.5 text-sm">
              <OutcomeIcon outcome={check.outcome} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="[overflow-wrap:anywhere]">{check.text}</p>
                {check.note ? (
                  <p className="text-xs whitespace-pre-wrap text-muted-foreground">{check.note}</p>
                ) : null}
                {check.outcome !== 'passed' && check.before === 'failed' ? (
                  <p className="text-xs font-medium">
                    {t('pipelines.release.failedBefore', 'It fails on the version before, too')}
                  </p>
                ) : null}
                {check.outcome === 'unchecked' ? (
                  <p className="text-xs font-medium">
                    {t('pipelines.result.unchecked', 'Check this one yourself')}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {pictures.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 @min-[40rem]/rail-page:grid-cols-4">
          {pictures.map((file) => (
            <PipelineFileThumbnail key={file.sha256} {...source} file={file} whole={false} />
          ))}
        </ul>
      ) : null}
      {others.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {others.map((file) => (
            <PipelineFileButton key={file.path} {...source} file={file} />
          ))}
        </div>
      ) : null}
    </section>
  )
}
