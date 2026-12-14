let listener: (environmentId: string) => void | Promise<void> = () => {}

export function setManagedLoomdPairingRepairedListener(
  next: (environmentId: string) => void | Promise<void>
): void {
  listener = next
}

export function notifyManagedLoomdPairingRepaired(environmentId: string): void | Promise<void> {
  return listener(environmentId)
}
