import React, { useState } from 'react'
import { toast } from 'sonner'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
const LazyHelpMenuItems = lazyWithRetry(
  () => import('./HelpMenuItems').then((module) => ({ default: module.HelpMenuItems })),
  { reloadKey: 'help-menu-items' }
)

const LazyMilestonesMenuItem = lazyWithRetry(
  () => import('./HelpMenuItems').then((module) => ({ default: module.MilestonesMenuItemContent })),
  { reloadKey: 'milestones-menu-item' }
)

export type SetupMilestones = { done: number; total: number }

/** Help's Milestones row (opens the setup guide). `badge` shows done/total as text (the rail's account menu). */
export function MilestonesMenuItem({
  milestones,
  progress = 'ring'
}: {
  milestones: SetupMilestones
  progress?: 'ring' | 'badge'
}): React.JSX.Element {
  return (
    <React.Suspense fallback={null}>
      <LazyMilestonesMenuItem milestones={milestones} progress={progress} />
    </React.Suspense>
  )
}

export function useHelpMenuItems(milestones: SetupMilestones | null): React.JSX.Element {
  const t = useTranslate()
  const [isRestartingLoom, setIsRestartingLoom] = useState(false)
  const lastShowOnboardingAtRef = React.useRef(0)
  const mountedRef = useMountedRef()

  // Owned here, not by the menu items: selecting Restart closes the menu and unmounts the items,
  // so a failure handled there would never clear isRestartingLoom or show the error.
  const handleRestartLoom = (): void => {
    if (isRestartingLoom) {
      return
    }
    setIsRestartingLoom(true)
    toast.info(t('auto.components.sidebar.SidebarSettingsHelpMenu.5161eef55d', 'Restarting Loom…'))
    void window.api.app.restart().catch((error) => {
      if (mountedRef.current) {
        setIsRestartingLoom(false)
        toast.error(
          t('auto.components.sidebar.SidebarSettingsHelpMenu.4e8f5710d3', "Couldn't restart Loom."),
          { description: error instanceof Error ? error.message : undefined }
        )
      }
    })
  }

  return (
    <React.Suspense fallback={null}>
      <LazyHelpMenuItems
        milestones={milestones}
        isRestartingLoom={isRestartingLoom}
        onRestartLoom={handleRestartLoom}
        lastShowOnboardingAtRef={lastShowOnboardingAtRef}
      />
    </React.Suspense>
  )
}
