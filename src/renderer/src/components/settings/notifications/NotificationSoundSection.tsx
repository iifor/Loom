import { toast } from 'sonner'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { usesBuiltInNotificationSound } from '../../../../../shared/notifications/notification-settings-types'
import { Label } from '../../ui/label'
import { Slider } from '../../ui/slider'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { FileAudio, Volume2 } from 'lucide-react'
import { getNotificationSoundOptions } from '@/components/notifications/notification-sound-options'
import { useTranslate } from '@/i18n/use-translate'

type NotificationSoundSectionProps = {
  notificationSettings: GlobalSettings['notifications']
  notificationsEnabled: boolean
  volumeDraft: number
  onVolumeDraftChange: (value: number) => void
  onVolumeCommit: (value: number) => void
  onUpdateNotificationSettings: (updates: Partial<GlobalSettings['notifications']>) => Promise<void>
}

export function NotificationSoundSection({
  notificationSettings,
  notificationsEnabled,
  volumeDraft,
  onVolumeDraftChange,
  onVolumeCommit,
  onUpdateNotificationSettings
}: NotificationSoundSectionProps): React.JSX.Element {
  const t = useTranslate()

  const previewSound = async (
    customSoundId: GlobalSettings['notifications']['customSoundId']
  ): Promise<void> => {
    if (!usesBuiltInNotificationSound(customSoundId)) {
      return
    }
    const result = await window.api.notifications.playSound({
      force: true,
      volume: volumeDraft
    })
    if (!result.played) {
      toast.error(
        t(
          'auto.components.settings.NotificationsPane.0fadad17ce',
          'Notification sound could not be played'
        )
      )
    }
  }

  const soundOptions = getNotificationSoundOptions()
  const handleSoundSelect = async (value: string): Promise<void> => {
    const option = soundOptions.find((candidate) => candidate.id === value)
    if (!option) {
      return
    }
    await onUpdateNotificationSettings({ customSoundId: option.id })
    await previewSound(option.id)
  }

  const selectedSoundId = notificationSettings.customSoundId

  return (
    <div data-settings-row="" className="space-y-2 py-2">
      <div className="space-y-0.5">
        <div className="flex items-center gap-2">
          <FileAudio className="size-4" />
          <Label>
            {t('auto.components.settings.NotificationsPane.b3c7207c8f', 'Notification sound')}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.NotificationsPane.2a2033c388',
            'Choose the alert Loom plays when a desktop notification is delivered.'
          )}
        </p>
      </div>
      <Select
        value={selectedSoundId}
        disabled={!notificationsEnabled}
        onValueChange={(value) => void handleSoundSelect(value)}
      >
        <SelectTrigger className="w-full max-w-[360px]" size="sm">
          <SelectValue
            placeholder={t(
              'auto.components.settings.NotificationsPane.c258cb96dc',
              'Choose notification sound'
            )}
          />
        </SelectTrigger>
        <SelectContent align="start" className="w-[--radix-select-trigger-width]">
          {soundOptions.map((option) => {
            const OptionIcon = option.icon
            return (
              <SelectItem key={option.id} value={option.id}>
                <OptionIcon className="size-4" />
                <span className="truncate">{option.title}</span>
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
      {usesBuiltInNotificationSound(selectedSoundId) ? (
        <div className="flex items-center gap-3 pt-1">
          <Volume2 className="size-4 text-muted-foreground" />
          <Slider
            value={[volumeDraft]}
            min={0}
            max={100}
            step={5}
            disabled={!notificationsEnabled}
            onValueChange={([value]) => onVolumeDraftChange(value)}
            onValueCommit={([value]) => onVolumeCommit(value)}
            className="flex-1"
            aria-label={t(
              'auto.components.settings.NotificationsPane.2a42dd8d6f',
              'Notification sound volume'
            )}
          />
          <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">
            {volumeDraft}%
          </span>
        </div>
      ) : null}
    </div>
  )
}
