/** How this copy of Loom was installed; decides the last step the user takes to delete the app. */
export type LoomUninstallInstallKind =
  | 'mac-app'
  | 'mac-homebrew'
  | 'windows-installer'
  | 'linux-appimage'
  | 'linux-package'
  | 'unknown'

/** One part of the cleanup, run in this order. */
export type LoomUninstallStep =
  | 'agent-hooks'
  | 'cli-command'
  | 'background-service'
  | 'hook-scripts'
  | 'ssh-hosts'
  | 'terminal-daemon'

export const LOOM_UNINSTALL_STEPS: readonly LoomUninstallStep[] = [
  'agent-hooks',
  'cli-command',
  'background-service',
  'hook-scripts',
  'ssh-hosts',
  // Last, so no other step depends on it; it ends the user's open terminals.
  'terminal-daemon'
]

/**
 * `kept-shared`: another Loom build still uses it, so it stays.
 * `needs-user`: Loom can't do it from here (an offline SSH host); the entry names what to run.
 */
export type LoomUninstallEntryState = 'present' | 'removed' | 'kept-shared' | 'needs-user' | 'error'

/** A file Loom changes; `loomData` is set when it sits in Loom's own data folder. */
export type LoomUninstallPath = {
  /** The full path, with the home folder shown as `~`. */
  path: string
  /** `relative` is the part after the account home or the data folder. */
  loomData: { kind: 'codex-account' | 'app-data'; relative: string } | null
}

export type LoomUninstallAgentEntry = {
  agent: string
  /** Every file Loom changes or deletes for this agent. */
  paths: LoomUninstallPath[]
  state: LoomUninstallEntryState
  /** One short line, e.g. "Permission denied". */
  detail: string | null
}

export type LoomUninstallHostEntry = {
  hostId: string
  label: string
  connected: boolean
  state: LoomUninstallEntryState
  detail: string | null
}

export type LoomUninstallSimpleEntry = {
  /** What the row shows on the right: a path, a command name, or a service label. */
  location: string
  state: LoomUninstallEntryState
  detail: string | null
}

/** What would change, and after a step runs, what did. Steps with nothing to do are null or empty. */
export type LoomUninstallPlan = {
  installKind: LoomUninstallInstallKind
  agents: LoomUninstallAgentEntry[]
  cliCommand: (LoomUninstallSimpleEntry & { commandName: string }) | null
  backgroundService: LoomUninstallSimpleEntry | null
  hookScripts: LoomUninstallSimpleEntry | null
  hosts: LoomUninstallHostEntry[]
  /** This machine's terminal daemon, present only while one is running; stopping it ends open terminals. */
  terminalDaemon: LoomUninstallSimpleEntry | null
  /** Set when another Loom build (stable, RC or dev) still uses the shared hooks. */
  otherLoomBuildName: string | null
  /** The app bundle, AppImage or install folder to reveal, when there is one. */
  appPath: string | null
  /** The command that deletes the app when the OS needs one (Homebrew, apt, dnf). */
  removeAppCommand: string | null
}

export type LoomUninstallRunStepArgs = {
  step: LoomUninstallStep
  /** Retry only these agents or hosts. */
  only?: string[]
}

export type LoomUninstallFinishAction = 'quit' | 'reveal-app' | 'open-windows-uninstaller'
