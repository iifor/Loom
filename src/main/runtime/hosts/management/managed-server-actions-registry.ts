/** Desktop main publishes managed-server actions for runtime RPC; headless hosts without a registry advertise none. */
import type {
  LoomdManagedPastLiveTerminals,
  LoomdManagedCancelStopResult,
  LoomdManagedDeployResult,
  LoomdManagedForgetResult,
  LoomdManagedRecoveryResult,
  LoomdManagedRollbackResult,
  LoomdManagedRuntimeStatus,
  LoomdManagedStopResult
} from '../../../../shared/remote-runtime/loomd-lifecycle/loomd-managed-runtime'

export type ManagedServerActions = {
  /** `terminalCensus: false` reports terminals as uncounted instead of asking the server. */
  status: (
    selector: string,
    options?: { terminalCensus?: boolean }
  ) => Promise<LoomdManagedRuntimeStatus>
  update: (
    selector: string,
    force: boolean,
    pastLiveTerminals?: LoomdManagedPastLiveTerminals,
    /** With force, accepts that terminals loomd runs itself end when the census cannot count them. */
    endInProcessTerminals?: boolean
  ) => Promise<LoomdManagedDeployResult>
  rollback: (selector: string) => Promise<LoomdManagedRollbackResult>
  /** `acceptChangedState` restores the snapshot over state a rejected build changed. */
  recover: (selector: string, acceptChangedState?: boolean) => Promise<LoomdManagedRecoveryResult>
  stop: (selector: string) => Promise<LoomdManagedStopResult>
  cancelStop: (selector: string) => Promise<LoomdManagedCancelStopResult>
  forget: (selector: string) => Promise<LoomdManagedForgetResult>
  /** Forget only while another saved entry still manages the same server. */
  forgetRedundant: (selector: string) => Promise<LoomdManagedForgetResult>
}

let registered: ManagedServerActions | null = null

export function registerManagedServerActions(actions: ManagedServerActions | null): void {
  registered = actions
}

export function getManagedServerActions(): ManagedServerActions | null {
  return registered
}
