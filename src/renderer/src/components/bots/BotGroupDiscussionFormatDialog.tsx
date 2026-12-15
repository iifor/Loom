import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  BOT_GROUP_DISCUSSION_BACKGROUND_MAX,
  BOT_GROUP_DISCUSSION_PROMPT,
  BOT_GROUP_DISCUSSION_PROMPT_MAX,
  BOT_GROUP_DISCUSSION_ROLE_MAX,
  BOT_GROUP_DISCUSSION_ROUNDS,
  BOT_GROUP_DISCUSSION_ROUNDS_MAX
} from '../../../../shared/bots/bot-group-discussion'
import type { BotGroupReplyMode } from '../../../../shared/bots/bot-group'

type Translate = ReturnType<typeof useTranslate>

const NO_MODERATOR = 'none'

/** What a discussion room's owner sets: the speaking format, the rounds before it pauses (0
 *  never), its background, its moderator and each member's role. */
export type BotGroupDiscussionSettings = {
  format: string
  rounds: number
  background: string
  moderatorBotId: string | null
  roles: Record<string, string>
}

export type BotGroupDiscussionMember = { id: string; name: string }

/** A room's discussion settings as the dialog shows them; the built-in ones for any other mode. */
export function botGroupDiscussionSettings(
  mode: BotGroupReplyMode,
  t: Translate
): BotGroupDiscussionSettings {
  const saved = mode.kind === 'discussion' ? mode : undefined
  return {
    format: saved?.prompt ?? t('bots.groups.discussionFormat.default', BOT_GROUP_DISCUSSION_PROMPT),
    rounds: saved?.pauseAfterRounds ?? BOT_GROUP_DISCUSSION_ROUNDS,
    background: saved?.background ?? '',
    moderatorBotId: saved?.moderatorBotId ?? null,
    roles: saved?.roles ?? {}
  }
}

/** Discussion mode with these settings; the host's built-in ones are left to the host. */
export function botGroupDiscussionMode({
  format,
  rounds,
  background,
  moderatorBotId,
  roles
}: BotGroupDiscussionSettings): BotGroupReplyMode {
  const prompt = format.trim()
  const context = background.trim()
  const keptRoles = Object.entries(roles)
    .map(([botId, role]) => [botId, role.trim()] as const)
    .filter(([botId, role]) => role && botId !== moderatorBotId)
  return {
    kind: 'discussion',
    ...(prompt && prompt !== BOT_GROUP_DISCUSSION_PROMPT ? { prompt } : {}),
    ...(rounds === BOT_GROUP_DISCUSSION_ROUNDS ? {} : { pauseAfterRounds: rounds }),
    ...(context ? { background: context } : {}),
    ...(moderatorBotId ? { moderatorBotId } : {}),
    ...(keptRoles.length > 0 ? { roles: Object.fromEntries(keptRoles) } : {})
  }
}

function rolePresets(t: Translate): { label: string; role: string }[] {
  return [
    {
      label: t('bots.groups.discussionFormat.presetSkeptic', 'Devil’s advocate'),
      role: t(
        'bots.groups.discussionFormat.presetSkepticRole',
        'Devil’s advocate: challenge the consensus forming in the room and look for where it is most likely wrong.'
      )
    },
    {
      label: t('bots.groups.discussionFormat.presetUser', 'User’s view'),
      role: t(
        'bots.groups.discussionFormat.presetUserRole',
        'User’s view: judge everything as a real user would: what it is good for and what would confuse them.'
      )
    },
    {
      label: t('bots.groups.discussionFormat.presetEngineer', 'Engineering'),
      role: t(
        'bots.groups.discussionFormat.presetEngineerRole',
        'Engineering: focus on whether and how it can be built, what has to change, and what it costs to build and maintain.'
      )
    },
    {
      label: t('bots.groups.discussionFormat.presetRisk', 'Cost and risk'),
      role: t(
        'bots.groups.discussionFormat.presetRiskRole',
        'Cost and risk: weigh the effort, side effects and cost of failure, and name the risks worth guarding against early.'
      )
    }
  ]
}

/** Edits who moderates, what members are told when their turn comes and when the discussion
 *  pauses; nothing is saved until Save. */
export function BotGroupDiscussionFormatDialog({
  settings,
  members,
  onSave,
  onClose
}: {
  settings: BotGroupDiscussionSettings
  members: readonly BotGroupDiscussionMember[]
  onSave: (settings: BotGroupDiscussionSettings) => Promise<boolean>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [format, setFormat] = useState(settings.format)
  const [rounds, setRounds] = useState(settings.rounds)
  const [background, setBackground] = useState(settings.background)
  const [moderatorBotId, setModeratorBotId] = useState(
    members.some((member) => member.id === settings.moderatorBotId) ? settings.moderatorBotId : null
  )
  const [roles, setRoles] = useState(settings.roles)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const fallback = t('bots.groups.discussionFormat.default', BOT_GROUP_DISCUSSION_PROMPT)
  const next = { format, rounds, background, moderatorBotId, roles }
  const changed =
    JSON.stringify(botGroupDiscussionMode(next)) !==
    JSON.stringify(botGroupDiscussionMode(settings))
  const speakers = members.filter((member) => member.id !== moderatorBotId)
  const presets = rolePresets(t)
  const setRole = (botId: string, role: string) =>
    setRoles((current) => ({ ...current, [botId]: role }))
  const save = async () => {
    setSaving(true)
    const saved = await onSave(next)
    setSaving(false)
    if (saved) {
      onClose()
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="flex max-h-[min(85vh,760px)] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('bots.groups.discussionFormat.title', 'Discussion settings')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'bots.groups.discussionFormat.description',
              'Members of this group take turns speaking until you stop them or the discussion pauses.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1 scrollbar-sleek">
          <div className="flex flex-col gap-1.5">
            <Label variant="dialog-field" htmlFor="bot-group-discussion-moderator">
              {t('bots.groups.discussionFormat.moderator', 'Moderator')}
            </Label>
            <Select
              value={moderatorBotId ?? NO_MODERATOR}
              onValueChange={(value) => setModeratorBotId(value === NO_MODERATOR ? null : value)}
            >
              <SelectTrigger id="bot-group-discussion-moderator" size="sm" className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_MODERATOR}>
                  {t('bots.groups.discussionFormat.noModerator', 'None: members take turns')}
                </SelectItem>
                {members.map((member) => (
                  <SelectItem key={member.id} value={member.id}>
                    {member.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t(
                'bots.groups.discussionFormat.moderatorHint',
                'Opens, sums up each round and picks who speaks next, then writes the final summary. It ends the discussion early once it has converged.'
              )}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label variant="dialog-field" htmlFor="bot-group-discussion-background">
              {t('bots.groups.discussionFormat.background', 'Background')}
            </Label>
            <Textarea
              id="bot-group-discussion-background"
              value={background}
              onChange={(event) => setBackground(event.target.value)}
              rows={4}
              maxLength={BOT_GROUP_DISCUSSION_BACKGROUND_MAX}
              placeholder={t(
                'bots.groups.discussionFormat.backgroundPlaceholder',
                'Project context, constraints, or what the discussion should produce'
              )}
              className="max-h-[30vh]"
            />
            <p className="text-xs text-muted-foreground">
              {t(
                'bots.groups.discussionFormat.backgroundHint',
                'Every member sees this with every turn.'
              )}
            </p>
          </div>
          {speakers.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label variant="dialog-field">
                {t('bots.groups.discussionFormat.roles', 'Member roles')}
              </Label>
              {speakers.map((member) => (
                <div key={member.id} className="flex items-center gap-2">
                  <span className="w-24 shrink-0 truncate text-sm">{member.name}</span>
                  <Input
                    aria-label={t('bots.groups.discussionFormat.roleFor', 'Role for {{name}}', {
                      name: member.name
                    })}
                    value={roles[member.id] ?? ''}
                    onChange={(event) => setRole(member.id, event.target.value)}
                    maxLength={BOT_GROUP_DISCUSSION_ROLE_MAX}
                    placeholder={t('bots.groups.discussionFormat.rolePlaceholder', 'No role')}
                    className="h-8 min-w-0 flex-1"
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="xs">
                        {t('bots.groups.discussionFormat.presets', 'Presets')}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {presets.map((preset) => (
                        <DropdownMenuItem
                          key={preset.label}
                          onSelect={() => setRole(member.id, preset.role)}
                        >
                          {preset.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                {t(
                  'bots.groups.discussionFormat.rolesHint',
                  'Each member argues from its own role. Different roles keep members from agreeing by default.'
                )}
              </p>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label variant="dialog-field" htmlFor="bot-group-discussion-rounds">
              {t('bots.groups.discussionFormat.rounds', 'Pause after rounds')}
            </Label>
            <Input
              id="bot-group-discussion-rounds"
              type="number"
              min={0}
              max={BOT_GROUP_DISCUSSION_ROUNDS_MAX}
              value={rounds}
              onChange={(event) =>
                setRounds(
                  Math.min(
                    BOT_GROUP_DISCUSSION_ROUNDS_MAX,
                    Math.max(0, Math.floor(Number(event.target.value)) || 0)
                  )
                )
              }
              className="h-8 w-20"
            />
            <p className="text-xs text-muted-foreground">
              {t(
                'bots.groups.discussionFormat.roundsHint',
                'A round is every member speaking once. After a pause, reply to continue. 0 never pauses.'
              )}
            </p>
          </div>
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger variant="chat">
              <ChevronRight
                className="mt-0.5 size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
                aria-hidden="true"
              />
              {t('bots.groups.discussionFormat.advanced', 'Advanced')}
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-1.5 pt-2">
              <div className="flex items-center justify-between gap-2">
                <Label variant="dialog-field" htmlFor="bot-group-discussion-format">
                  {t('bots.groups.discussionFormat.format', 'Speaking format')}
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={format.trim() === fallback.trim()}
                  onClick={() => setFormat(fallback)}
                >
                  {t('bots.groups.discussionFormat.restore', 'Restore default format')}
                </Button>
              </div>
              <Textarea
                id="bot-group-discussion-format"
                value={format}
                onChange={(event) => setFormat(event.target.value)}
                rows={8}
                maxLength={BOT_GROUP_DISCUSSION_PROMPT_MAX}
                className="max-h-[40vh]"
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  'bots.groups.discussionFormat.formatHint',
                  'Each member gets this with every turn.'
                )}
              </p>
            </CollapsibleContent>
          </Collapsible>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('bots.groups.discussionFormat.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !format.trim() || !changed}
            onClick={() => void save()}
          >
            {t('bots.groups.discussionFormat.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
