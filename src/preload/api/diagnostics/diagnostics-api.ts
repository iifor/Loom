import type { ResourceViewAdmission } from '../../../shared/diagnostics/resource-view-admission'
import type { PerfNoticeSignals } from '../../../shared/diagnostics/perf-notice-signals'
import type { FrameMainWindowState } from '../../../shared/diagnostics/frame-window-state'
import type { MemorySnapshot, StatsSummary } from '../../../shared/diagnostics/process-stats-types'

export type StatsApi = {
  getSummary: () => Promise<StatsSummary>
}

export type MemoryApi = {
  getSnapshot: (admission?: ResourceViewAdmission) => Promise<MemorySnapshot | null>
  readPerfNoticeSignals: () => Promise<PerfNoticeSignals | null>
  countHiddenBrowserPages: (hiddenForMs: number) => Promise<number>
  resourceWindowVisible: () => Promise<boolean>
  onResourceWindowVisibility: (callback: (visible: boolean) => void) => () => void
}

export type DiagnosticsApi = {
  readFrameWindowState: () => Promise<FrameMainWindowState>
}
