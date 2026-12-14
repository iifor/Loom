import type {
  LoomUninstallFinishAction,
  LoomUninstallPlan,
  LoomUninstallRunStepArgs
} from '../../../shared/uninstall/loom-uninstall-types'

export type LoomUninstallApi = {
  /** Read-only: what the cleanup would change on this machine. */
  getPlan: () => Promise<LoomUninstallPlan>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (args: LoomUninstallRunStepArgs) => Promise<LoomUninstallPlan>
  finish: (action: LoomUninstallFinishAction) => Promise<void>
}
