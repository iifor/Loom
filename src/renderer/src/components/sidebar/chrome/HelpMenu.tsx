import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useHelpMenuItems, type SetupMilestones } from './help-menu-controller'

export function HelpMenu({
  trigger,
  side,
  align,
  milestones
}: {
  trigger: React.ReactElement
  side: 'top' | 'right'
  align: 'start' | 'end'
  milestones: SetupMilestones | null
}): React.JSX.Element {
  const t = useTranslate()
  const items = useHelpMenuItems(milestones)
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={side} sideOffset={side === 'top' ? 4 : 6}>
          {t('auto.components.sidebar.SidebarSettingsHelpMenu.2991a0106c', 'Help')}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={side} align={align} sideOffset={8} className="w-52">
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
