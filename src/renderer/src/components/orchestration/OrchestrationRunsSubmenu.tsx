import React, { useState } from 'react'
import { Network, Settings2 } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { resolveWorktreeOperationRoute } from '@/lib/workspace/ownership/worktree-operation-route'
import { openOrchestrationRunTab } from '@/lib/orchestration/orchestration-run-tab'
import type { RunInfo } from './run-view/run-activity-types'

const RECENT_RUNS = 8

type Listing = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; runs: RunInfo[] }

function openCollaborationFlowSettings(): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'orchestration', repoId: null })
  state.openSettingsPage()
}

/** Recent collaborations on this workspace's host, plus a shortcut to manage flows. */
export function OrchestrationRunsSubmenu({
  worktreeId
}: {
  worktreeId: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [listing, setListing] = useState<Listing>({ kind: 'loading' })

  const load = (): void => {
    setListing({ kind: 'loading' })
    const route = resolveWorktreeOperationRoute(useAppStore.getState(), worktreeId)
    const target = runtimeTargetForOwnerEnvironment(route?.runtimeEnvironmentId ?? null)
    callRuntimeRpc<{ runs: RunInfo[] }>(target, 'orchestration.runList', { limit: RECENT_RUNS })
      .then((result) => setListing({ kind: 'ready', runs: result.runs }))
      .catch(() => setListing({ kind: 'error' }))
  }

  return (
    <DropdownMenuSub onOpenChange={(open) => open && load()}>
      <DropdownMenuSubTrigger>
        <Network className="size-4" />
        {t('orchestration.run.tabTitle', 'Collaboration')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-80">
        <DropdownMenuLabel>
          {t('orchestration.run.history', 'Collaboration history')}
        </DropdownMenuLabel>
        {listing.kind === 'loading' ? (
          <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
            <LoadingSpinner className="size-3" />
            {t('orchestration.run.historyLoading', 'Loading…')}
          </div>
        ) : listing.kind === 'error' ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {t('orchestration.run.historyFailed', 'Could not load collaborations')}
          </div>
        ) : listing.runs.length === 0 ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {t('orchestration.run.historyEmpty', 'No collaborations yet')}
          </div>
        ) : (
          listing.runs.map((run) => (
            <DropdownMenuItem
              key={run.id}
              onSelect={() => openOrchestrationRunTab(worktreeId, { runId: run.id })}
            >
              <span className="min-w-0 flex-1 truncate">{run.objective}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {new Date(run.created_at).toLocaleDateString(intlLocale, {
                  month: 'short',
                  day: 'numeric'
                })}
              </span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openCollaborationFlowSettings}>
          <Settings2 className="size-4" />
          {t('orchestration.collab.manageFlows', 'Manage flows…')}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
