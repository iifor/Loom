import React from 'react'
import { Plus, X } from 'lucide-react'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { lookAroundSupported } from '../../../../shared/bots/bot-look-around'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { newDraftMember, type PipelineDraft } from './pipeline-draft'
import { PipelineFormField, PipelineSelect } from './PipelineFormField'

export function PipelineDiscussionFields({
  hostId,
  draft,
  onChange
}: {
  hostId: ExecutionHostId
  draft: PipelineDraft
  onChange: (changes: Partial<PipelineDraft>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useHostBots(hostId).filter((bot) => lookAroundSupported(bot.agent))
  const groups = useBotGroups().filter(
    (group) =>
      group.hostId === hostId &&
      group.replyMode.kind === 'discussion' &&
      group.replyMode.moderatorBotId
  )
  const botOptions = (current: string) =>
    bots
      .filter(
        (bot) =>
          bot.id === current ||
          (bot.id !== draft.moderatorBotId && !draft.members.some(({ botId }) => botId === bot.id))
      )
      .map((bot) => ({ value: bot.id, label: bot.name }))
  const setMember = (index: number, changes: Partial<PipelineDraft['members'][number]>): void =>
    onChange({
      members: draft.members.map((member, at) =>
        at === index ? { ...member, ...changes } : member
      )
    })
  const pickBot = t('pipelines.form.pickBot', 'Pick a bot')
  return (
    <>
      <PipelineFormField label={t('pipelines.form.where', 'Discussion group')}>
        {(id) => (
          <PipelineSelect
            id={id}
            value={draft.discussion}
            options={[
              {
                value: 'group',
                label: t('pipelines.form.standing', 'A standing group, new thread each round')
              },
              {
                value: 'temporary',
                label: t('pipelines.form.temporary', 'A new group each round')
              }
            ]}
            onChange={(value) =>
              onChange({ discussion: value === 'temporary' ? 'temporary' : 'group' })
            }
          />
        )}
      </PipelineFormField>
      {draft.discussion === 'group' ? (
        <PipelineFormField
          label={t('pipelines.form.group', 'Group')}
          hint={t(
            'pipelines.form.groupHint',
            'Lists groups set to Discussion replies with a moderator. Only Claude and Codex bots can take part.'
          )}
        >
          {(id) => (
            <PipelineSelect
              id={id}
              value={draft.groupId}
              placeholder={
                groups.length > 0
                  ? t('pipelines.form.pickGroup', 'Pick a group')
                  : t('pipelines.form.noGroups', 'No group fits yet')
              }
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
              onChange={(groupId) => onChange({ groupId })}
            />
          )}
        </PipelineFormField>
      ) : (
        <>
          <PipelineFormField
            label={t('pipelines.form.moderator', 'Moderator')}
            hint={
              bots.length < 2
                ? t(
                    'pipelines.form.needBots',
                    'A discussion needs at least two Claude or Codex bots.'
                  )
                : undefined
            }
          >
            {(id) => (
              <PipelineSelect
                id={id}
                value={draft.moderatorBotId}
                placeholder={pickBot}
                options={botOptions(draft.moderatorBotId)}
                onChange={(moderatorBotId) => onChange({ moderatorBotId })}
              />
            )}
          </PipelineFormField>
          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 text-sm">{t('pipelines.form.members', 'Members')}</legend>
            {draft.members.map((member, index) => (
              <div key={member.key} className="flex items-center gap-2">
                <PipelineSelect
                  label={pickBot}
                  value={member.botId}
                  placeholder={pickBot}
                  options={botOptions(member.botId)}
                  onChange={(botId) => setMember(index, { botId })}
                />
                <Input
                  density="compact"
                  value={member.role}
                  onChange={(event) => setMember(index, { role: event.target.value })}
                  aria-label={t('pipelines.form.role', 'Role')}
                  placeholder={t('pipelines.form.rolePlaceholder', 'Role, such as the user’s side')}
                />
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  disabled={draft.members.length === 1}
                  aria-label={t('pipelines.form.removeMember', 'Remove member')}
                  onClick={() =>
                    onChange({ members: draft.members.filter((_, at) => at !== index) })
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
            {draft.members.length < Math.min(8, bots.length - 1) ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange({ members: [...draft.members, newDraftMember()] })}
              >
                <Plus />
                {t('pipelines.form.addMember', 'Add member')}
              </Button>
            ) : null}
          </fieldset>
          <PipelineFormField label={t('pipelines.form.rounds', 'Rounds at most')}>
            {(id) => (
              <Input
                id={id}
                type="number"
                min={1}
                max={10}
                density="compact"
                className="w-24"
                value={draft.rounds}
                onChange={(event) => onChange({ rounds: event.target.value })}
              />
            )}
          </PipelineFormField>
        </>
      )}
    </>
  )
}
