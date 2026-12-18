import React from 'react'
import { CopyTextButton } from '@/components/clipboard/CopyTextButton'
import CommentMarkdown, {
  type CommentMarkdownExtension
} from '@/components/comment-markdown/CommentMarkdown'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const reportMarkdown: CommentMarkdownExtension = {
  remarkPlugins: [],
  sanitizeAttributes: {},
  components: { img: ({ alt }) => <span>{alt}</span> }
}

export const RunReport = React.memo(function RunReport({
  text,
  collapsed,
  title
}: {
  text: string
  collapsed?: boolean
  title?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="relative">
      <div className="absolute -top-1 -right-1">
        <CopyTextButton text={text} label={t('common.copy', 'Copy')} />
      </div>
      {title ? (
        <p className="mb-1 pr-6 text-2xs font-semibold text-status-success">{title}</p>
      ) : null}
      <CommentMarkdown
        content={text}
        extension={reportMarkdown}
        renderMermaid={false}
        unknownHtmlAsText
        className={cn(
          'leading-relaxed',
          !title && 'pr-6',
          collapsed && 'max-h-[6.5em] overflow-clip'
        )}
        inert={collapsed}
      />
    </div>
  )
})
