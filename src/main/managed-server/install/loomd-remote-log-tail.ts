// Decorate logged errors with a bounded redacted host tail, never telemetry; missing host evidence preserves the original failure.
import { redactString } from '../../../shared/observability/redactor'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { LOOMD_LOG_FILENAME } from './loomd-remote-host-support'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  loomdWindowsSlotOpCommand,
  readLoomdWindowsEncodedAnswer
} from './loomd-remote-windows-node'
import { LOOMD_WINDOWS_LOG_TAIL_MARKER } from '../host-state/loomd-windows-host-script'
import type { LoomdRemoteExecTarget } from './loomd-remote-runtime-control'

export const LOOMD_LOG_TAIL_LINES = 40
export const LOOMD_LOG_TAIL_MAX_BYTES = 8 * 1024
// Error decoration must not add an unbounded delay.
const LOOMD_LOG_TAIL_TIMEOUT_MS = 10_000

export function loomdLogTailCommand(host: RemoteHostPlatform, slotDir: string): string {
  const log = joinRemotePath(host, slotDir, LOOMD_LOG_FILENAME)
  if (isWindowsRemoteHost(host)) {
    return loomdWindowsSlotOpCommand(host, slotDir, 'log-tail', [
      log,
      String(LOOMD_LOG_TAIL_MAX_BYTES)
    ])
  }
  return `tail -c ${LOOMD_LOG_TAIL_MAX_BYTES} ${quotePosixShell(log)} 2>/dev/null || true`
}

export function parseLoomdLogTail(host: RemoteHostPlatform, output: string): string | null {
  const raw = isWindowsRemoteHost(host)
    ? (readLoomdWindowsEncodedAnswer(output, LOOMD_WINDOWS_LOG_TAIL_MARKER) ?? '')
    : output
  const bounded = Buffer.from(raw, 'utf8').subarray(-LOOMD_LOG_TAIL_MAX_BYTES).toString('utf8')
  const lines = bounded.replace(/\s+$/u, '').split(/\r?\n/u).slice(-LOOMD_LOG_TAIL_LINES)
  const tail = redactString(lines.join('\n'))
  return tail.trim() ? tail : null
}

async function readLoomdLogTail(
  target: LoomdRemoteExecTarget,
  slotDir: string
): Promise<string | null> {
  try {
    // Observe cancellation failures without reusing the already-aborted request signal.
    const output = await execCommand(target.conn, loomdLogTailCommand(target.host, slotDir), {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: LOOMD_LOG_TAIL_TIMEOUT_MS
    })
    return parseLoomdLogTail(target.host, output)
  } catch (error) {
    console.warn('[ssh] Could not read the loomd.log tail:', error)
    return null
  }
}

export async function withLoomdLogTail(
  target: LoomdRemoteExecTarget,
  slotDir: string,
  message: string
): Promise<string> {
  const tail = await readLoomdLogTail(target, slotDir)
  return tail ? `${message}\nLast lines of loomd.log:\n${tail}` : message
}
