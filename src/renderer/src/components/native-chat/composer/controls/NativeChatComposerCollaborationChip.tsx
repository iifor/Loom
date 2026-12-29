import { ChevronDown, Network } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store/index'
import { NativeChatComposerModeChip } from './NativeChatComposerModeChip'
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
  const selected = chip.flowId ?? DYNAMIC_FLOW_VALUE
  const dynamicLabel = t('orchestration.collab.dynamicMode', 'Dynamic plan')
  const triggerLabel = chip.flowName ?? dynamicLabel
  return (
    <span className="inline-flex items-center gap-1">
      <NativeChatComposerModeChip
        icon={Network}
        label={t('orchestration.collab.chip', 'Multi-agent')}
        exitLabel={t('orchestration.collab.exitMode', 'Exit multi-agent collaboration')}
        onExit={() => {
          chip.exit()
          onDone?.()
        }}
      />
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
