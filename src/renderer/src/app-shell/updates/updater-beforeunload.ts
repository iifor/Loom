import {
  LOOM_APP_RESTART_ABORTED_EVENT,
  LOOM_APP_RESTART_STARTED_EVENT,
  LOOM_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT,
  LOOM_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT
} from '../../../../shared/updater/updater-renderer-events'
import { LOOM_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT } from '../../../../shared/app-lifecycle/shutdown/renderer-shutdown-events'

let intentionalAppRestartInProgress = false

export function isIntentionalAppRestartInProgress(): boolean {
  return intentionalAppRestartInProgress
}

export function registerUpdaterBeforeUnloadBypass(): () => void {
  const markInProgress = (): void => {
    intentionalAppRestartInProgress = true
  }
  const clearInProgress = (): void => {
    intentionalAppRestartInProgress = false
  }

  window.addEventListener(LOOM_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT, markInProgress)
  window.addEventListener(LOOM_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT, clearInProgress)
  window.addEventListener(LOOM_APP_RESTART_STARTED_EVENT, markInProgress)
  window.addEventListener(LOOM_APP_RESTART_ABORTED_EVENT, clearInProgress)
  window.addEventListener(LOOM_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT, clearInProgress)

  return () => {
    window.removeEventListener(LOOM_UPDATER_QUIT_AND_INSTALL_STARTED_EVENT, markInProgress)
    window.removeEventListener(LOOM_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT, clearInProgress)
    window.removeEventListener(LOOM_APP_RESTART_STARTED_EVENT, markInProgress)
    window.removeEventListener(LOOM_APP_RESTART_ABORTED_EVENT, clearInProgress)
    window.removeEventListener(LOOM_RENDERER_SHUTDOWN_CHECKPOINT_ABORTED_EVENT, clearInProgress)
    // HMR can re-register listeners; cleanup must reset the flag so failed restarts cannot suppress later unsaved-change prompts.
    intentionalAppRestartInProgress = false
  }
}
