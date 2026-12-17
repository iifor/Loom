// How a requirement reads, in the app and in what the agents doing it are given.
import type { CopyTranslate } from '../i18n/english-translate'
import type { PipelineBriefContent } from './pipeline-brief'
import type { PipelineBrief } from './pipeline-records'

export function pipelinePriorityLabel(
  priority: PipelineBriefContent['priority'],
  t: CopyTranslate
): string {
  return {
    high: t('pipelines.priority.high', 'High'),
    medium: t('pipelines.priority.medium', 'Medium'),
    low: t('pipelines.priority.low', 'Low')
  }[priority]
}

export function pipelineKindLabel(
  kind: PipelineBriefContent['kinds'][number],
  t: CopyTranslate
): string {
  return {
    code: t('pipelines.kind.code', 'Code'),
    video: t('pipelines.kind.video', 'Video'),
    image: t('pipelines.kind.image', 'Image'),
    text: t('pipelines.kind.text', 'Writing'),
    other: t('pipelines.kind.other', 'Other')
  }[kind]
}

/** A confirmed brief as Markdown, for a chat that does the work. */
export function pipelineBriefMarkdown(brief: PipelineBrief, t: CopyTranslate): string {
  const { content } = brief
  const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n')
  const part = (title: string, body: string) => (body ? `## ${title}\n\n${body}` : '')
  return [
    `# ${content.title}`,
    t(
      'pipelines.brief.locked',
      'Requirement #{{number}} v{{version}}, confirmed. Do not change it.',
      {
        number: brief.number,
        version: brief.version
      }
    ),
    part(t('pipelines.brief.goal', 'Goal'), content.goal),
    part(
      t('pipelines.brief.kinds', 'Deliverables'),
      content.kinds.map((kind) => pipelineKindLabel(kind, t)).join(', ')
    ),
    part(t('pipelines.brief.scope', 'To do'), list(content.scope)),
    part(t('pipelines.brief.outOfScope', 'Not to do'), list(content.outOfScope)),
    part(
      t('pipelines.brief.acceptance', 'Acceptance'),
      content.acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n')
    ),
    part(
      t('pipelines.brief.evidence', 'Based on'),
      list(brief.evidence.map((item) => item.title ?? item.text.split('\n')[0]))
    ),
    part(t('pipelines.brief.disputes', 'Still disputed'), list(content.disputes))
  ]
    .filter(Boolean)
    .join('\n\n')
}
