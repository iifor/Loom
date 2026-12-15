import os from 'node:os'
import { app, clipboard, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { nativeHangCaptureDirectory } from '../../hang-watchdog/native-hang-capture-store'
import { createPreviousNativeHangReport } from '../../hang-watchdog/previous-native-hang-report'
import { unrecoveredStallImportSettled } from '../../hang-watchdog/previous-unrecovered-stall-import'
import {
  type CrashReportCopyDiagnosticsArgs,
  formatCrashReportText,
  formatUncapturedCrashReportText
} from '../../../shared/crash-reporting/crash-reporting'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { rendererCrashBreadcrumbOrigin } from '../../../shared/crash-reporting/crash-breadcrumb-origin'
import {
  assertClipboardTextWriteWithinLimit,
  isClipboardTextWriteTooLargeError
} from '../../../shared/clipboard/clipboard-text'
import { recordRendererErrorReport } from './crash-reporting-renderer-error-report'
import { recordRendererBreadcrumbFromRenderer } from './crash-reporting-renderer-breadcrumbs'
import {
  getLatestPendingReport,
  getLatestSendableReport,
  getRequestedCrashReport
} from './crash-reporting-sendable-reports'
function buildUncapturedCrashReportText(notes: string | undefined): string {
  return formatUncapturedCrashReportText(
    {
      createdAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: os.platform(),
      osRelease: os.release(),
      arch: os.arch(),
      electronVersion: process.versions.electron ?? 'unknown',
      chromeVersion: process.versions.chrome ?? 'unknown'
    },
    notes
  )
}

export function registerCrashReportingHandlers(
  store: CrashReportStore,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const directory = nativeHangCaptureDirectory(getCanonicalUserDataPath())
  const previousHang =
    process.platform === 'darwin'
      ? createPreviousNativeHangReport({
          store,
          directory,
          processStartedAt: Date.now() - process.uptime() * 1000
        })
      : null
  if (ipc === ipcMain) {
    for (const channel of [
      'crashReports:getLatestPending',
      'crashReports:getLatestReport',
      'crashReports:dismiss',
      'crashReports:copyLatestDiagnostics',
      'crashReports:recordRendererError'
    ]) {
      ipcMain.removeHandler(channel)
    }
    ipcMain.removeAllListeners('crashReports:recordBreadcrumb')
    ipcMain.on(
      'crashReports:recordBreadcrumb',
      (event, args?: { name?: unknown; data?: unknown }) => {
        const sender = event?.sender
        const origin =
          typeof sender?.id === 'number' ? rendererCrashBreadcrumbOrigin(sender.id) : undefined
        recordRendererBreadcrumbFromRenderer(args, origin)
      }
    )
  }

  ipc.handle('crashReports:getLatestPending', () => getLatestPendingReport(store))

  ipc.handle('crashReports:getLatestReport', async () => {
    // Every platform with the watchdog files the startup stall import; wait so Help never races it.
    await unrecoveredStallImportSettled()
    await previousHang?.ensureImported()
    return getLatestSendableReport(store)
  })

  ipc.handle('crashReports:dismiss', async (_event, args: { reportId: string }) => {
    return store.dismiss(args.reportId)
  })

  ipc.handle(
    'crashReports:copyLatestDiagnostics',
    async (_event, args?: CrashReportCopyDiagnosticsArgs) => {
      const report = await getRequestedCrashReport(store, args)
      const baseText = report
        ? formatCrashReportText(report, args?.notes)
        : buildUncapturedCrashReportText(args?.notes)
      try {
        await clipboard.writeText(assertClipboardTextWriteWithinLimit(baseText))
      } catch (error) {
        if (isClipboardTextWriteTooLargeError(error)) {
          return { ok: false as const, error: 'Crash diagnostics are too large to copy safely.' }
        }
        throw error
      }
      return { ok: true as const }
    }
  )

  ipc.handle('crashReports:recordRendererError', async (event, args: unknown) => {
    try {
      return await recordRendererErrorReport(store, args, event?.sender?.id)
    } catch (error) {
      console.error('[crash-reporting] Failed to record renderer error report:', error)
      return { ok: false, error: 'Failed to record renderer error report.' }
    }
  })
}
