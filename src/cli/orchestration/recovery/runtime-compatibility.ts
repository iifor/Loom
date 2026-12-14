import { basename } from 'node:path'
import { RuntimeClientError } from '../../runtime/connection/types'

// A packaged launcher and a shared tool process publish LOOM_CLI_COMMAND as their executable's path.
function compatibilityCommand(
  raw: string | undefined
): 'loom' | 'loom-ide' | 'loom-dev' | undefined {
  const name = basename((raw ?? '').trim().replaceAll('\\', '/'))
    .replace(/\.(exe|cmd)$/i, '')
    .toLowerCase()
  return name === 'loom' || name === 'loom-ide' || name === 'loom-dev' ? name : undefined
}

export function resolveCompatibilityCliCommand(): 'loom' | 'loom-ide' | 'loom-dev' {
  return (
    compatibilityCommand(process.env.LOOM_CLI_COMMAND) ??
    (process.platform === 'linux' ? 'loom-ide' : 'loom')
  )
}

export function resolvePackagedWindowsCompatibilityCommand(): 'loom' | 'loom-ide' | undefined {
  if (process.env.LOOM_WINDOWS_PACKAGED_CLI_LAUNCHER !== '1') {
    return undefined
  }
  const command = compatibilityCommand(process.env.LOOM_CLI_COMMAND)
  if (command === 'loom' || command === 'loom-ide') {
    return command
  }
  throw new RuntimeClientError(
    'invalid_argument',
    'The packaged Loom launcher did not provide a valid resume command. No question was created.'
  )
}

export async function flushOrchestrationStdout(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write('', (error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

export function isDevCliInvocation(): boolean {
  return (
    process.env.LOOM_DEV_CLI_INVOCATION === '1' ||
    (process.env.LOOM_USER_DATA_PATH?.includes('loom-dev') ?? false)
  )
}

// Linux desktop installs the app CLI as `loom-ide` (GNOME's screen reader owns `loom`), while
// Loom terminals advertise their shim via LOOM_CLI_COMMAND, dev launchers are `loom-dev`, and
// SSH/headless Node CLIs stay `loom`.
export function resolveInvokedCliCommand(): string {
  if (process.platform !== 'linux') {
    return 'loom'
  }
  const configured = process.env.LOOM_CLI_COMMAND?.trim()
  if (configured) {
    return basename(configured)
  }
  if (isDevCliInvocation()) {
    return 'loom-dev'
  }
  return process.env.ELECTRON_RUN_AS_NODE === '1' ? 'loom-ide' : 'loom'
}
