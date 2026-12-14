export const LOOMD_PAIRING_REPAIR_FAILED_CODE = 'loomd_pairing_repair_failed'

export class LoomdManagedPairingRepairFailedError extends Error {
  readonly code = LOOMD_PAIRING_REPAIR_FAILED_CODE
  constructor(reason: string) {
    super(
      `${LOOMD_PAIRING_REPAIR_FAILED_CODE}: the Loom server on this host no longer accepts this ` +
        `computer, and Loom couldn't pair with it again over SSH: ${reason}. Nothing on the host ` +
        `was stopped; its terminals can't be verified until Loom pairs again. Connect again to retry.`
    )
    this.name = 'LoomdManagedPairingRepairFailedError'
  }
}
