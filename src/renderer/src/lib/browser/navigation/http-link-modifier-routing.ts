/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsLoom: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsLoom: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsLoom: false, wantsSystemBrowser: true }
  }
  return { wantsLoom: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}
