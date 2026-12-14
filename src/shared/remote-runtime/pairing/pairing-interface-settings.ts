/** A discovered network adapter picked by the user, followed by name if its address changes. */
export type PairingInterfaceChoice = { name: string; address: string }

export type PairingInterfaceSettings = {
  /** Share this computer: interface picked for "Another device", kept while it is briefly disconnected. */
  runtimePairingInterface?: PairingInterfaceChoice | null
}
