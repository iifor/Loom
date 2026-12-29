import React from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store/index'
import { cn } from '@/lib/class-names'
import type { NativeChatCollaborationChip } from '../submit/use-native-chat-collaboration-mode'

function openFlowSettings(): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'orchestration', repoId: null })
  state.openSettingsPage()
}

const DYNAMIC_FLOW_VALUE = '__dynamic__'

export function NativeChatComposerCollaborationChip({
  chip,
  onDone
}: {
  chip: NativeChatCollaborationChip
  onDone?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const checkboxId = React.useId()
  const selected = chip.flowId ?? DYNAMIC_FLOW_VALUE
  const dynamicLabel = t('orchestration.collab.dynamicMode', 'Dynamic plan')
  const triggerLabel = chip.flowName ?? dynamicLabel

  if (!chip.active) {
    return (
      <label
        htmlFor={checkboxId}
        className="inline-flex h-6 cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Checkbox
          id={checkboxId}
          size="sm"
          checked={false}
          data-composer-collaborate-checkbox=""
          onCheckedChange={(checked) => {
            if (checked === true) {
              chip.setActive(true)
              onDone?.()
            }
          }}
        />
        <span data-composer-label>{t('orchestration.collab.chip', 'Multi-agent')}</span>
      </label>
    )
  }

  return (
    <span className="inline-flex items-center gap-0.5">
      <label
        htmlFor={checkboxId}
        className={cn(
          'inline-flex h-6 cursor-pointer select-none items-center gap-1.5 rounded-md bg-accent/60 px-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent'
        )}
      >
        <Checkbox
          id={checkboxId}
          size="sm"
          checked
          aria-label={t('orchestration.collab.exitMode', 'Exit multi-agent collaboration')}
          data-composer-collaborate-checkbox=""
          onCheckedChange={(checked) => {
            if (checked !== true) {
              chip.exit()
              onDone?.()
            }
          }}
        />
        <span data-composer-label>{t('orchestration.collab.chip', 'Multi-agent')}</span>
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={t('orchestration.collab.chooseFlow', 'Choose collaboration flow')}
          >
            <span data-composer-label>{triggerLabel}</span>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuLabel>
            {t('orchestration.collab.modeMenuLabel', 'Planning mode')}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={selected}
            onValueChange={(id) => {
              chip.selectFlow(id === DYNAMIC_FLOW_VALUE ? null : id)
              onDone?.()
            }}
          >
            <DropdownMenuRadioItem value={DYNAMIC_FLOW_VALUE}>
              {t('orchestration.collab.dynamicModeOption', 'Dynamic plan (auto routing)')}
            </DropdownMenuRadioItem>
            {chip.flows.length > 0 ? <DropdownMenuSeparator /> : null}
            {chip.flows.length > 0 ? (
              <DropdownMenuLabel>
                {t('orchestration.collab.flows', 'Collaboration flow')}
              </DropdownMenuLabel>
            ) : null}
            {chip.flows.map((flow) => (
              <DropdownMenuRadioItem key={flow.id} value={flow.id}>
                {flow.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openFlowSettings}>
            {t('orchestration.collab.manageRoutingAndPresets', 'Routing & presets…')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
