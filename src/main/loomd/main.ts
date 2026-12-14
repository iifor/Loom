import '../memory/host-malloc-tunables-claim'
import '../ipc/pty/host-env/inherited-loom-identity-claim'
import '../layout-owner/server-layout-owner-claim'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  LOOMD_VERSION,
  LOOMD_VERSION_FILENAME
} from '../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { main } from './serve-startup/loomd-command-startup'
import { resolveLoomdExitCode } from './serve-startup/loomd-exit-code'
import { reserveServeStdoutForReadiness } from '../server/serve-stdout-boundary'
import {
  evaluateLoomdNativePreflightReport,
  runLoomdNativePreflightVerdict
} from './native-runtime/loomd-native-preflight'
import {
  LOOMD_PROFILE_PREFLIGHT_FLAG,
  LOOMD_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/loomd-distribution/loomd-profile-preflight'
import { onNodePtyLoadFailure } from '../providers/pty/node-pty-load-failure'
import {
  confirmBundledLoomdStartupQualified,
  discardBundledLoomdStartupQualification,
  forgetBundledLoomdStartupQualification,
  preflightBundledLoomdStartup,
  runLoomdProfilePreflight
} from './runtime-launch/loomd-profile-preflight'
import { assertLoomdServerRuntime } from './runtime-launch/loomd-bundled-runtime'
import {
  formatLoomdNativePreflightReport,
  LOOMD_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/loomd-distribution/loomd-native-preflight-report'
import {
  LOOMD_CANCEL_MANAGED_STOP_FLAG,
  LOOMD_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/loomd-lifecycle/loomd-stop-request'
import {
  LOOMD_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/loomd-lifecycle/windows-breakaway-launch'
import { runWindowsBreakawayLaunchIfRequested } from './runtime-launch/windows-breakaway-launcher'
import { parseArgs } from './serve-startup/loomd-command-arguments'
import { LOOMD_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/loomd-lifecycle/loomd-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { probeRustPtyHostReadiness } from '../pty/rust-pty-host/rust-pty-binary-path'
import { LOOMD_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/loomd-lifecycle/loomd-startup-failure'

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()

function failStartup(error: unknown): void {
  console.error(LOOMD_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveLoomdExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--loomd-smoke-load-check')) {
  // Activation loads lazily at startup; load it here so the guard still covers its graph.
  void import('../backend/core-runtime-activation').then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--loomd-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/loomd-structured-provider-smoke')
    .then(({ smokeLoadLoomdStructuredProviders }) => smokeLoadLoomdStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  runWindowsBreakawayLaunchIfRequested(LOOMD_WINDOWS_BREAKAWAY_CONTRACT, process.argv)
} else if (
  process.argv[2] === LOOMD_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === LOOMD_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/loomd-managed-stop-command').then(
    ({ runLoomdManagedStopCommandAndExit }) =>
      runLoomdManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === LOOMD_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/loomd-stale-lock-reclaim').then(
    ({ runLoomdStaleLockReclaimCommandAndExit }) =>
      runLoomdStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startLoomdProcess()
}

async function readLoomdCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(join(installSiblingDir(dirname(__filename)), LOOMD_VERSION_FILENAME), 'utf8')
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return LOOMD_VERSION
}

function startLoomdProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readLoomdCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void main(argv).catch(failStartup)
      return
    }
    assertLoomdServerRuntime()
    const flag = process.argv[2]
    if (flag === LOOMD_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void evaluateLoomdNativePreflightReport()
        .then(({ status, reason }) => {
          const report = formatLoomdNativePreflightReport(status, reason)
          process.stdout.write(`${report}\n`, () => process.exit(0))
        })
        .catch(failStartup)
    } else if (
      (flag === LOOMD_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === LOOMD_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void runLoomdProfilePreflight(process.argv[3], {
        nativeFeatures: flag === LOOMD_PROFILE_PREFLIGHT_FLAG,
        servedUserDataPath: process.argv[4]
      })
        // The owner reads EOF; lingering native handles must not keep this probe alive.
        .then(() => process.stdout.write('', () => process.exit(0)))
        .catch(failStartup)
    } else {
      // Stdout is the readiness API; send incidental diagnostics to stderr.
      reserveServeStdoutForReadiness()
      void preflightBundledLoomdStartup()
        .then(async (qualified) => {
          onNodePtyLoadFailure(() => void discardBundledLoomdStartupQualification())
          // Probe before deferred node-pty loading can crash this process; skip when a slot already
          // qualified on this unchanged host or the Rust loom-terminal-host binary passes its probe.
          const rustPtyHost = qualified ? 'ready' : await probeRustPtyHostReadiness()
          if (
            runLoomdNativePreflightVerdict({ qualified: rustPtyHost === 'ready', rustPtyHost }) !==
            'ok'
          ) {
            forgetBundledLoomdStartupQualification()
          }
          return main()
        })
        .then(confirmBundledLoomdStartupQualified)
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
