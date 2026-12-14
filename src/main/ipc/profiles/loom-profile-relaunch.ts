import { BrowserWindow, dialog, type WebContents } from 'electron'
import { relaunchApp, type AppRelaunchReason } from '../../startup/quit/app-relaunch'
import { quitProcess } from '../../startup/quit/process-quit-request'
import { translateMain } from '../../i18n/main-i18n'
import type { LoomProfileAppExit } from '../../../shared/loom-profiles/loom-profiles'

type ProfileRelaunchReason = Extract<AppRelaunchReason, `profile-${string}`>

export type ProfileReopenNotice = 'profile-switched' | 'project-moved'

async function showReopenLoomNotice(
  sender: WebContents,
  notice: ProfileReopenNotice
): Promise<void> {
  const window = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender)
  // Skip headless and hidden windows so the notice cannot hold the quit open unseen.
  if (!window?.isVisible()) {
    return
  }
  const title =
    notice === 'profile-switched'
      ? translateMain('loomProfiles.reopenNotice.switchedTitle', 'Profile switched')
      : translateMain('loomProfiles.reopenNotice.movedTitle', 'Project moved')
  await dialog.showMessageBox(window, {
    type: 'info',
    buttons: [translateMain('loomProfiles.reopenNotice.okButton', 'OK')],
    defaultId: 0,
    title,
    message: title,
    detail: translateMain('loomProfiles.reopenNotice.detail', 'Reopen Loom to finish.')
  })
}

/** Pass reopenNotice only when the change committed; a failed relaunch then tells the user to reopen Loom. */
export function scheduleProfileRelaunch(
  reason: ProfileRelaunchReason,
  sender: WebContents,
  reopenNotice?: ProfileReopenNotice
): LoomProfileAppExit {
  if (!sender.isDestroyed()) {
    sender.send('app:restart-committed')
  }
  // Normal quit preserves renderer scrollback, PTY teardown, stats flush and final daemon checkpoints.
  const scheduleQuit = (): void => {
    setTimeout(quitProcess, 150)
  }
  try {
    relaunchApp(reason)
  } catch {
    // The profile change cannot be undone, so Loom still quits; relaunchApp recorded the failure.
    if (reopenNotice) {
      void showReopenLoomNotice(sender, reopenNotice)
        .catch(() => {})
        .then(scheduleQuit)
    } else {
      scheduleQuit()
    }
    return 'relaunch-failed'
  }
  scheduleQuit()
  return 'relaunching'
}
