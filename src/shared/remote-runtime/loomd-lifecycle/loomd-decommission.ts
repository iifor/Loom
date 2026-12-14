import type { LoomdManagedRefusal } from './loomd-managed-runtime'
import type { LoomdDaemonRetirementVerdict } from './loomd-stop-request'

export type LoomdDecommissionResult =
  | {
      outcome: 'decommissioned'
      version: string
      /** The daemon's fate: `retired`, or kept with its terminals (`live`/`unverifiable`). */
      retirement: LoomdDaemonRetirementVerdict
    }
  | LoomdManagedRefusal
