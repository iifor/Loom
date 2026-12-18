import React, { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { Translate } from '@/i18n/use-translate'
import { gateReply, type RunAttention } from './run-attention-model'

function heading(attention: RunAttention, t: Translate): { title: string; text: string } {
  switch (attention.kind) {
    case 'gate':
      return {
        title: t('orchestration.run.needsYou.gateTitle', 'Question for you'),
        text: attention.task
          ? t('orchestration.run.needsYou.gateFrom', 'From "{{task}}"', { task: attention.task })
          : ''
      }
    case 'blocked':
      return {
        title: t('orchestration.run.needsYou.blockedTitle', 'Stopped at "{{task}}"', {
          task: attention.task
        }),
        text: attention.reason
      }
    case 'plan':
      return {
        title: t('orchestration.run.needsYou.planTitle', 'The plan is ready: {{count}} tasks', {
          count: attention.count
        }),
        text: t(
          'orchestration.run.needsYou.planText',
          'Review the tasks below before starting. Expand a task to see its details.'
        )
      }
    case 'verify':
      return {
        title: t('orchestration.run.needsYou.verifyTitle', 'All {{count}} tasks are done', {
          count: attention.count
        }),
        text: t(
          'orchestration.run.needsYou.verifyText',
          'Check the result against the acceptance criteria.'
        )
      }
  }
}

/** Replies that settle the attention in one click, as the message the coordinator receives. */
function quickReplies(attention: RunAttention, t: Translate): { label: string; message: string }[] {
  switch (attention.kind) {
    case 'gate':
      return attention.options.map((option) => ({
        label: option,
        message: gateReply(attention, option, t)
      }))
    case 'blocked':
      return [
        {
          label: t('orchestration.run.needsYou.retry', 'Ask to retry'),
          message: t(
            'orchestration.run.needsYou.retryReply',
            '"{{task}}" stopped. Find the cause and try again.',
            { task: attention.task }
          )
        }
      ]
    case 'plan':
      return [
        {
          label: t('orchestration.run.needsYou.start', 'Start'),
          message: t('orchestration.run.needsYou.startReply', 'The plan looks good. Start.')
        }
      ]
    case 'verify':
      return [
        {
          label: t('orchestration.run.needsYou.accept', 'Accept'),
          message: t('orchestration.run.needsYou.acceptReply', 'Verified. I accept the result.')
        }
      ]
  }
}

function inputHint(attention: RunAttention, t: Translate): string {
  switch (attention.kind) {
    case 'gate':
      return attention.options.length > 0
        ? t('orchestration.run.needsYou.ownAnswer', 'Or write your own answer')
        : t('orchestration.run.needsYou.answer', 'Write your answer')
    case 'blocked':
      return t('orchestration.run.needsYou.instructions', 'Suggest how to proceed')
    case 'plan':
      return t('orchestration.run.needsYou.planChanges', 'Describe changes to the plan')
    case 'verify':
      return t('orchestration.run.needsYou.resultChanges', 'Describe what still needs work')
  }
}

/** Everything the Run waits on the user for, answered in place; replies go to the coordinating chat. */
export function RunAttentionCard({
  attention,
  delivered = null,
  onSend,
  onAccept,
  onFocusAgent,
  onSelectTask,
  onQuestion,
  t
}: {
  onQuestion: (key: string) => void
  attention: RunAttention
  delivered?: 'sent' | 'draft' | null
  /** Absent when the coordinating chat is unknown, such as on hosts without `runCoordinatorSession`. */
  onSend?: (text: string, feedback: boolean) => 'sent' | 'draft' | null
  onAccept?: () => void
  onFocusAgent?: (handle: string) => void
  onSelectTask?: (taskId: string) => void
  t: Translate
}): React.JSX.Element {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const { title, text } = heading(attention, t)
  const answer = drafts[attention.key] ?? ''
  const [feedbackSent, setFeedbackSent] = useState<string | null>(null)
  const hint = inputHint(attention, t)
  const send = (message: string, feedback = false): void => {
    if (!onSend || delivered) {
      return
    }
    const result = onSend(message, feedback)
    if (!result) {
      return
    }
    setDrafts({ ...drafts, [attention.key]: '' })
    if (feedback && result === 'sent') {
      setFeedbackSent(attention.key)
    } else if (attention.kind === 'verify' && result === 'sent') {
      onAccept?.()
    }
  }
  const replies = onSend ? quickReplies(attention, t) : []

  return (
    <section
      aria-live="polite"
      className="flex min-h-0 flex-col gap-2.5 [&>*:not(ol)]:shrink-0 rounded-lg border border-status-warning-border bg-status-warning-background/40 px-4 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {text ? (
            <p className="line-clamp-3 wrap-anywhere text-xs text-muted-foreground">{text}</p>
          ) : null}
        </div>
        {attention.kind === 'gate' && attention.keys.length > 1 ? (
          <div className="flex items-center gap-1 text-xs">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={attention.index === 0}
              onClick={() => onQuestion(attention.keys[attention.index - 1])}
            >
              {t('components.native-chat.question.previous', 'Previous question')}
            </Button>
            <span className="tabular-nums text-muted-foreground">
              {attention.index + 1} / {attention.keys.length}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={attention.index === attention.keys.length - 1}
              onClick={() => onQuestion(attention.keys[attention.index + 1])}
            >
              {t('components.native-chat.question.nextQuestion', 'Next question')}
            </Button>
          </div>
        ) : null}
      </div>
      {attention.kind === 'gate' ? (
        <p className="text-sm whitespace-pre-wrap wrap-anywhere">{attention.question}</p>
      ) : null}
      {attention.kind === 'verify' ? (
        <VerifyResults results={attention.results} onSelectTask={onSelectTask} t={t} />
      ) : null}
      {attention.kind === 'blocked' && attention.handle && onFocusAgent ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="w-fit"
          onClick={() => onFocusAgent(attention.handle!)}
        >
          {t('orchestration.run.needsYou.inspectFailure', 'See what the agent did')}
          <ArrowUpRight className="size-3" aria-hidden="true" />
        </Button>
      ) : null}
      {delivered ? (
        <p className="text-xs text-muted-foreground">
          {delivered === 'sent'
            ? t('orchestration.run.needsYou.sent', 'Sent to the coordinator')
            : t(
                'orchestration.run.needsYou.draft',
                'Your reply is waiting in the coordinator chat; send it there'
              )}
        </p>
      ) : (
        <>
          {replies.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {replies.map((reply, index) => (
                <Button
                  key={attention.key + reply.label}
                  type="button"
                  size="sm"
                  className="h-auto min-h-8 max-w-full whitespace-normal wrap-anywhere"
                  variant={attention.kind === 'gate' || index > 0 ? 'outline' : 'default'}
                  onClick={() => send(reply.message)}
                >
                  {reply.label}
                </Button>
              ))}
            </div>
          ) : null}
          {attention.kind === 'gate' && !onSend && attention.options.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('orchestration.run.clarify.options', 'Options: {{options}}', {
                options: attention.options.join(' / ')
              })}
            </p>
          ) : null}
          {onSend ? (
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (answer.trim()) {
                  if (attention.kind === 'gate') {
                    send(gateReply(attention, answer.trim(), t))
                  } else {
                    send(
                      t(
                        'orchestration.run.needsYou.feedback',
                        'Regarding “{{title}}” — {{answer}}',
                        { title, answer: answer.trim() }
                      ),
                      true
                    )
                  }
                }
              }}
            >
              <Textarea
                key={attention.key}
                value={answer}
                rows={1}
                aria-label={
                  attention.kind === 'gate'
                    ? t('orchestration.run.needsYou.answerLabel', 'Your answer')
                    : hint
                }
                placeholder={hint}
                className="min-h-8 max-h-24 flex-1 resize-none"
                onChange={(event) => {
                  setFeedbackSent(null)
                  setDrafts({ ...drafts, [attention.key]: event.target.value })
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              <Button type="submit" size="sm" disabled={!answer.trim()}>
                {t('orchestration.run.needsYou.send', 'Send')}
              </Button>
            </form>
          ) : null}
          {feedbackSent === attention.key ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t('orchestration.run.needsYou.sent', 'Sent to the coordinator')}
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}

/** Each task's report in one place, so accepting does not mean digging through the timeline. */
function VerifyResults({
  results,
  onSelectTask,
  t
}: {
  results: { taskId: string; task: string; result: string }[]
  onSelectTask?: (taskId: string) => void
  t: Translate
}): React.JSX.Element {
  return (
    <ol className="scrollbar-sleek flex max-h-48 min-h-14 flex-col overflow-y-auto divide-y divide-border rounded-md border border-border bg-background">
      {results.map((row, index) => (
        <li key={row.taskId}>
          <button
            type="button"
            disabled={!onSelectTask}
            onClick={() => onSelectTask?.(row.taskId)}
            className="flex w-full items-start gap-2 px-2.5 py-2 text-left outline-none enabled:cursor-pointer enabled:hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="mt-px w-5 shrink-0 text-2xs font-semibold text-status-success">
              T{index + 1}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs font-medium wrap-anywhere">{row.task}</span>
              <span className="line-clamp-2 text-xs whitespace-pre-line wrap-anywhere text-muted-foreground">
                {row.result || t('orchestration.run.needsYou.noResult', 'No report')}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
