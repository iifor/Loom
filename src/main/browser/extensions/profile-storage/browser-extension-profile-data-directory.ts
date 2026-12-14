import { app } from 'electron'
import { join } from 'node:path'

let loomProfileDirectory: string | null = null

/** Browser profile ids repeat across Loom profiles ("default"), so their extension data lives per Loom profile. */
export function configureBrowserExtensionProfileDataDirectory(profileDirectory: string): void {
  loomProfileDirectory = profileDirectory
}

/** Root of the per-browser-profile extension stores (sync storage, grants and state, DNR). */
export function getBrowserExtensionProfileDataDirectory(): string {
  return join(loomProfileDirectory ?? app.getPath('userData'), 'browser-extensions')
}
