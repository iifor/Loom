import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import {
  buildWslExecArgs,
  buildWslLoginShellCommand
} from '../../../../shared/shell/wsl/wsl-login-shell-command'
import { windowsSystem32Binary } from '@loom/process-host/windows-system-binary'
import {
  hasCodexStateDbBackfillRecoveryGivenUp,
  startCodexStateDbBackfillRecoveryInBackground
} from '../../../codex/history/index/codex-state-db-backfill-recovery'
import { getHiddenProbeWslCwdSetupCommands } from '../../../lib/hidden-probe-cwd'
import { codexUnavailable } from './codex-rate-limit-unavailable'

export function buildWslCodexCommand(
  codexHomePath: string,
  args: string[]
): { command: string; args: string[] } | null {
  const wslInfo = parseWslUncPath(codexHomePath)
  if (process.platform !== 'win32' || !wslInfo) {
    return null
  }
  const setupCommands = [
    ...getHiddenProbeWslCwdSetupCommands(),
    `export CODEX_HOME=${quotePosixShell(wslInfo.linuxPath)}`
  ].join(' && ')
  const execSuffix = `${args.map(quotePosixShell).join(' ')} <&3 >&4 3<&- 4>&-`
  const loginShellCommand = buildWslLoginShellCommand(
    [setupCommands, `exec codex ${execSuffix}`].join(' && ')
  )
  const command = [
    'exec 3<&0',
    'exec 4>&1',
    'exec </dev/null',
    'exec >/dev/null',
    loginShellCommand
  ].join('\n')
  return {
    command: windowsSystem32Binary('wsl.exe'),
    args: buildWslExecArgs(wslInfo.distro, ['sh', '-c', command])
  }
}

export function processEnvWithoutCodexHome(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.CODEX_HOME
  return env
}

export function readCodexUsageDuringStateDbBackfill(home: string): ProviderRateLimits {
  void startCodexStateDbBackfillRecoveryInBackground(home)
  return codexUnavailable(
    hasCodexStateDbBackfillRecoveryGivenUp(home)
      ? `Codex could not rebuild its session index in ${home}; restart Loom to retry (a codex wrapper that sets CODEX_HOME can cause this)`
      : 'Codex is rebuilding its session index; usage will refresh when recovery finishes',
    'error'
  )
}
