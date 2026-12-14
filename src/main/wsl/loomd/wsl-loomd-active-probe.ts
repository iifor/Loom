/**
 * WSL reads an active slot's liveness, readiness and pid in one guest command; SSH keeps
 * `probeActiveLoomdReadiness`'s separate reads. The answers are judged exactly as those are.
 */
import type { LoomdHostTarget } from '../../managed-server/install/loomd-host-transport'
import type { LoomdRemoteContext } from '../../managed-server/install/loomd-remote-context'
import { loomdLivenessProbeCommand } from '../../managed-server/install/loomd-remote-launch'
import { readLoomdReadinessNowCommand } from '../../managed-server/install/loomd-remote-readiness-wait'
import { execLoomdRemote } from '../../managed-server/install/loomd-remote-runtime-control'
import { LOOMD_PID_FILENAME } from '../../managed-server/install/loomd-remote-host-support'
import { managedLoomdInstallDir } from '../../managed-server/lifecycle/loomd-managed-runtime-context'
import {
  activeLoomdReadinessFromOutput,
  assertActiveLoomdLive,
  LoomdActiveReadinessError
} from '../../managed-server/activation/loomd-active-readiness'
import { computeLocalLoomdBuildHash } from '../../managed-server/install/loomd-local-build-hash'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { LOOMD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__LOOM_WSL_ACTIVE_PROBE_END__'
const WSL_HOST_LAUNCH = '__LOOM_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__LOOM_OTHER_LAUNCH__'

/**
 * How the serving loomd was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslLoomdLaunchMode = 'wsl-host' | 'other' | 'unknown'

type WslContext = LoomdRemoteContext<LoomdHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(context.host, managedLoomdInstallDir(context, fullVersion), LOOMD_PID_FILENAME)
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `loomd_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$loomd_lp" in "" | *[!0-9]*) ;; ` +
    `*) loomd_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$loomd_lp/environ"); ` +
    `if [ -n "$loomd_le" ]; then if printf '%s\\n' "$loomd_le" | ` +
    `grep -qx ${quotePosixShell(`${LOOMD_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

function parseLaunchMode(output: string): WslLoomdLaunchMode {
  // A pid file without its newline runs the pid and the answer together.
  return output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslLoomdPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), { signal })
  )
}

/** Each section ends with a marker on its own line; the newline before it is the probe's own. */
export function wslLoomdActiveProbeCommand(context: WslContext, fullVersion: string): string {
  const installDir = managedLoomdInstallDir(context, fullVersion)
  const end = `printf '\\n%s\\n' ${SECTION_END}`
  return [
    loomdLivenessProbeCommand(context.host, installDir),
    end,
    readLoomdReadinessNowCommand(context.host, installDir),
    end,
    pidCommand(context, fullVersion),
    // Same section as the pid: parsePid reads only its first number.
    launchModeCommand(context, fullVersion)
  ].join('\n')
}

export async function probeWslActiveLoomd(
  context: WslContext,
  localLoomdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslLoomdLaunchMode }> {
  const output = await execLoomdRemote(
    { conn: context.connection, host: context.host, signal },
    wslLoomdActiveProbeCommand(context, fullVersion)
  )
  const sections = output.split(`\n${SECTION_END}\n`)
  if (sections.length !== 3) {
    throw new LoomdActiveReadinessError(
      'unverifiable',
      `loomd ${fullVersion} process state is unverifiable.`
    )
  }
  const [liveness = '', readiness = '', pid = ''] = sections
  const expectation = { buildHash: computeLocalLoomdBuildHash(localLoomdDir), fullVersion }
  assertActiveLoomdLive(liveness, expectation)
  return {
    readiness: activeLoomdReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchMode(pid)
  }
}
