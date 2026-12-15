import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import { readPersistedFloatingTerminalPanelViewState } from '../../../components/floating-terminal/state/floating-terminal-panel-view-state'

export function createUiSurfaceActions(set: UISliceSet, _get: UISliceGet): Partial<UISlice> {
  return {
    workspacePortScan: null,
    workspacePortScansByKey: {},
    workspacePortScanRefreshing: false,
    setWorkspacePortScan: (scan) =>
      set((state) => {
        if (!scan) {
          if (!state.workspacePortScan && Object.keys(state.workspacePortScansByKey).length === 0) {
            return state
          }
          return { workspacePortScan: null, workspacePortScansByKey: {} }
        }
        if (
          state.workspacePortScan?.key === scan.key &&
          state.workspacePortScan.result === scan.result &&
          state.workspacePortScansByKey[scan.key] === scan.result
        ) {
          return state
        }
        return {
          workspacePortScan: scan,
          workspacePortScansByKey: { ...state.workspacePortScansByKey, [scan.key]: scan.result }
        }
      }),
    // Why: target changes rebuild the aggregate without republishing or clearing per-host scans.
    setWorkspacePortScanProjection: (scan) =>
      set((state) => {
        if (
          state.workspacePortScan?.key === scan?.key &&
          state.workspacePortScan?.result === scan?.result
        ) {
          return state
        }
        return { workspacePortScan: scan }
      }),
    // Why: drop stale per-host scans in one store update so a large host set can't fan out notifications to every subscriber.
    replaceWorkspacePortScans: (scansByKey, projection) =>
      set((state) => {
        if (
          state.workspacePortScansByKey === scansByKey &&
          state.workspacePortScan?.key === projection?.key &&
          state.workspacePortScan?.result === projection?.result
        ) {
          return state
        }
        return { workspacePortScansByKey: scansByKey, workspacePortScan: projection }
      }),
    setWorkspacePortScanForKey: (key, result) =>
      set((state) => {
        const currentResult = state.workspacePortScansByKey[key]
        if (currentResult === result || (!result && !currentResult)) {
          return state
        }
        const nextScansByKey = { ...state.workspacePortScansByKey }
        if (result) {
          nextScansByKey[key] = result
        } else {
          delete nextScansByKey[key]
        }
        return {
          workspacePortScansByKey: nextScansByKey,
          workspacePortScan:
            state.workspacePortScan?.key === key
              ? result
                ? { key, result }
                : null
              : state.workspacePortScan
        }
      }),
    // Preserve root identity so no-op writes do not notify every store subscriber.
    setWorkspacePortScanRefreshing: (refreshing) =>
      set((state) =>
        state.workspacePortScanRefreshing === refreshing
          ? state
          : { workspacePortScanRefreshing: refreshing }
      ),

    pendingRevealWorktree: null,
    pendingRevealSidebarRow: null,
    // Activity view unmounts workspaces; incidental activation must not switch bodies or queue a surprise reveal.
    revealWorktreeInSidebar: (worktreeId, options) =>
      set((state) =>
        state.sidebarBody === 'agents'
          ? state
          : {
              pendingRevealSidebarRow: null,
              pendingRevealWorktree: {
                worktreeId,
                ...(options?.rowKey ? { rowKey: options.rowKey } : {}),
                ...(options?.executionHostId ? { executionHostId: options.executionHostId } : {}),
                behavior: options?.behavior ?? 'smooth',
                ...(options?.highlight ? { highlight: true } : {}),
                ...(options?.beginRename ? { beginRename: true } : {})
              }
            }
      ),
    revealSidebarRow: (rowKey, options) =>
      set((state) =>
        state.sidebarBody === 'agents'
          ? state
          : {
              pendingRevealWorktree: null,
              pendingRevealSidebarRow: {
                rowKey,
                behavior: options?.behavior ?? 'smooth',
                ...(options?.highlight === false ? {} : { highlight: true })
              }
            }
      ),
    clearPendingRevealWorktreeId: (expected) =>
      set((state) =>
        expected !== undefined && state.pendingRevealWorktree !== expected
          ? state
          : { pendingRevealWorktree: null }
      ),
    clearPendingRevealSidebarRow: (expected) =>
      set((state) =>
        expected !== undefined && state.pendingRevealSidebarRow !== expected
          ? state
          : { pendingRevealSidebarRow: null }
      ),
    scrollToDiffCommentId: null,
    setScrollToDiffCommentId: (id) => set({ scrollToDiffCommentId: id }),
    floatingWorkspacePath: null,
    setFloatingWorkspacePath: (path) =>
      set((state) =>
        state.floatingWorkspacePath === (path || null)
          ? state
          : { floatingWorkspacePath: path || null }
      ),
    // Restore floating panel size/open state to avoid reopen/remaximize reflow of live TUI buffers (floating-terminal-panel-view-state).
    floatingWorkspacePanelOpen: readPersistedFloatingTerminalPanelViewState()?.open === true,
    setFloatingWorkspacePanelOpen: (open) =>
      set((state) =>
        state.floatingWorkspacePanelOpen === open ? state : { floatingWorkspacePanelOpen: open }
      ),
    floatingWorkspaceEnabledForWindow: false,
    openFloatingWorkspaceForWindow: () =>
      set({ floatingWorkspaceEnabledForWindow: true, floatingWorkspacePanelOpen: true }),
    hideFloatingWorkspaceForWindow: () =>
      set({ floatingWorkspaceEnabledForWindow: false, floatingWorkspacePanelOpen: false })
  }
}
