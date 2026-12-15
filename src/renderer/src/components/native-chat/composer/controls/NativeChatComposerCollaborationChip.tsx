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

export function NativeChatComposerCollaborationChip({
  chip,
  onDone
}: {
  chip: NativeChatCollaborationChip
  onDone?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const selected = chip.flows.find((flow) => flow.name === chip.flowName)?.id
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
            <span data-composer-label>{chip.flowName}</span>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuLabel>
            {t('orchestration.collab.flows', 'Collaboration flow')}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={selected}
            onValueChange={(id) => {
              chip.selectFlow(id)
              onDone?.()
            }}
          >
            {chip.flows.map((flow) => (
              <DropdownMenuRadioItem key={flow.id} value={flow.id}>
                {flow.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openFlowSettings}>
            {t('orchestration.collab.manageFlows', 'Manage flows…')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
