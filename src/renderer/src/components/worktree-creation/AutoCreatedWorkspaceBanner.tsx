import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { getWorktreeOnHostFromState } from '@/store/workspaces/selection/worktree-on-host-selector'
import { PaneTopBanner } from '@/components/terminal-pane/appearance/pane-top-banner/PaneTopWarningBanner'
import { useWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import {
  dismissAutoCreatedWorkspace,
  reopenAutoCreatedWorkspaceComposer,
  undoAutoCreatedWorkspace,
  useAutoCreatedWorkspace,
  type AutoCreatedWorkspace
} from '@/lib/workspace/creation/auto-created-workspaces'

/** Under the tab bar of a workspace created from defaults: change its settings or take it back. */
export function AutoCreatedWorkspaceBanner({
  worktreeId
}: {
  worktreeId: string | null
}): React.JSX.Element | null {
  const entry = useAutoCreatedWorkspace(worktreeId)
  return entry ? <AutoCreatedWorkspaceBannerStrip key={entry.worktreeId} entry={entry} /> : null
}

function AutoCreatedWorkspaceBannerStrip({
  entry
}: {
  entry: AutoCreatedWorkspace
}): React.JSX.Element | null {
  const t = useTranslate()
  const [undoing, setUndoing] = useState(false)
  const name = useAppStore(
    (state) =>
      getWorktreeOnHostFromState(state, entry.worktreeId, entry.hostId)?.displayName ?? null
  )
  const status = useWorktreeActivityStatus(entry.worktreeId)
  // Once an agent has started, the defaults were accepted and Undo would only refuse.
  const started = status === 'working' || status === 'permission' || status === 'done'
  useEffect(() => {
    if (started) {
      dismissAutoCreatedWorkspace(entry.worktreeId)
    }
  }, [started, entry.worktreeId])
  if (name === null || started) {
    return null
  }
  return (
    <PaneTopBanner
      tone="quiet"
      className="shrink-0 px-3"
      title={t('auto.lib.autoCreatedWorkspaceBanner.title', 'Created {{name}} with defaults', {
        name
      })}
      primaryAction={
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => reopenAutoCreatedWorkspaceComposer(entry.worktreeId)}
          >
            {t('auto.lib.autoCreatedWorkspaceBanner.edit', 'Change settings')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={undoing}
            onClick={() => {
              setUndoing(true)
              void undoAutoCreatedWorkspace(entry.worktreeId).finally(() => setUndoing(false))
            }}
          >
            {t('auto.lib.autoCreatedWorkspaceBanner.undo', 'Undo')}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={t('auto.lib.autoCreatedWorkspaceBanner.dismiss', 'Dismiss')}
            onClick={() => dismissAutoCreatedWorkspace(entry.worktreeId)}
          >
            <X />
          </Button>
        </div>
      }
    />
  )
}
