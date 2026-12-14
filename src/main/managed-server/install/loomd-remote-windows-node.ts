// SSH DefaultShell may be cmd.exe or PowerShell; commands must parse identically in both.
import { currentLoomdFence } from '../activation/loomd-activation-fence-scope'
import { LOOMD_WINDOWS_FENCE_ARG } from '../host-state/loomd-windows-host-fence-ops'
import {
  LOOMD_NODE_RUNTIME_DIR_PREFIX,
  LOOMD_NODE_RUNTIME_WINDOWS_EXECUTABLE,
  LOOMD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { randomUUID } from 'node:crypto'
import type { LoomdHostTransport } from './loomd-host-transport'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import {
  joinRemotePath,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { quotePowerShellLiteral as powerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'
import { LOOMD_WINDOWS_COMMAND_LINE_UNSAFE_CODE } from '../../loomd/diagnostics/loomd-host-unavailable'
import {
  LOOMD_WINDOWS_HOST_SCRIPT,
  LOOMD_WINDOWS_HOST_SCRIPT_FILENAME,
  LOOMD_WINDOWS_HOST_SCRIPT_PRESENT,
  type LoomdWindowsHostOp
} from '../host-state/loomd-windows-host-script'

const BARE_EXECUTABLE = /^[A-Za-z]:\\[A-Za-z0-9._+~\\-]*$/u
// Leading digits are quoted: PowerShell would read `1e5` as a number and pass `100000`.
const BARE_ARGUMENT = /^[A-Za-z-][A-Za-z0-9._:+=/\\-]*$/u
// cmd.exe expands %; PowerShell expands $, backticks and typographic quotes inside double quotes.
const UNQUOTABLE = /["%$`\r\n\u201C\u201D\u201E\u2018\u2019\u201A\u201B]/u

export class LoomdWindowsCommandLineError extends Error {
  readonly code = LOOMD_WINDOWS_COMMAND_LINE_UNSAFE_CODE
  constructor(value: string) {
    super(
      `Loom cannot pass ${JSON.stringify(value)} to node.exe on this Windows host: it contains ` +
        'a character cmd.exe or PowerShell would expand.'
    )
    this.name = 'LoomdWindowsCommandLineError'
  }
}

function windowsPath(value: string): string {
  return value.replace(/\//gu, '\\')
}

function quotedArgument(value: string): string {
  if (BARE_ARGUMENT.test(value)) {
    return value
  }
  // A trailing backslash would escape the closing quote for CommandLineToArgvW.
  if (value === '' || UNQUOTABLE.test(value) || value.endsWith('\\')) {
    throw new LoomdWindowsCommandLineError(value)
  }
  return `"${value}"`
}

function isStandaloneWindowsLoomdExecutable(program: string): boolean {
  const lower = program.toLowerCase()
  return lower === 'loomd.exe' || lower.endsWith('\\loomd.exe')
}

export function loomdWindowsNodeCommandLine(executable: string, args: readonly string[]): string {
  const program = windowsPath(executable)
  const standalone = isStandaloneWindowsLoomdExecutable(program)
  const argv = args.map(quotedArgument)
  if (!standalone && BARE_EXECUTABLE.test(program)) {
    return [program, ...argv].join(' ')
  }
  // The inner line is single-quoted PowerShell inside one double-quoted argument both shells keep.
  for (const value of [program, ...args]) {
    if (UNQUOTABLE.test(value)) {
      throw new LoomdWindowsCommandLineError(value)
    }
  }
  // Compiled standalone Bun binaries honor BUN_BE_BUN/BUN_OPTIONS; scrub both across cmd.exe & PowerShell.
  const scrubPrefix = standalone
    ? ['Remove-Item', 'Env:BUN_BE_BUN,Env:BUN_OPTIONS', '-ErrorAction', 'SilentlyContinue;']
    : []
  const inner = [...scrubPrefix, '&', ...[program, ...args].map(powerShellLiteral)].join(' ')
  return `powershell.exe -NoProfile -NonInteractive -Command "${inner}"`
}

export function loomdRemoteBaseDir(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR)
}

export function loomdWindowsBaseDir(host: RemoteHostPlatform, slotDir: string): string {
  return remoteDirname(slotDir, host)
}

export function loomdWindowsPinnedNodePath(host: RemoteHostPlatform, baseDir: string): string {
  const target: NodeRuntimeTarget = host.arch === 'arm64' ? 'win32-arm64' : 'win32-x64'
  return joinRemotePath(
    host,
    baseDir,
    LOOMD_RUNTIMES_DIRNAME,
    `${LOOMD_NODE_RUNTIME_DIR_PREFIX}${pinnedNodeRuntimeAsset(target).executableSha256}`,
    LOOMD_NODE_RUNTIME_WINDOWS_EXECUTABLE
  )
}

function loomdWindowsHostScriptPath(host: RemoteHostPlatform, baseDir: string): string {
  return joinRemotePath(host, baseDir, LOOMD_WINDOWS_HOST_SCRIPT_FILENAME)
}

export function loomdWindowsHostOpCommand(
  host: RemoteHostPlatform,
  baseDir: string,
  op: LoomdWindowsHostOp,
  args: readonly string[]
): string {
  const fence = currentLoomdFence()
  return loomdWindowsNodeCommandLine(loomdWindowsPinnedNodePath(host, baseDir), [
    loomdWindowsHostScriptPath(host, baseDir),
    ...(fence ? [LOOMD_WINDOWS_FENCE_ARG, fence.lockDir, fence.token] : []),
    op,
    ...args
  ])
}

export function loomdWindowsSlotOpCommand(
  host: RemoteHostPlatform,
  slotDir: string,
  op: LoomdWindowsHostOp,
  args: readonly string[]
): string {
  return loomdWindowsHostOpCommand(host, loomdWindowsBaseDir(host, slotDir), op, args)
}

export function loomdWindowsHomeOpCommand(
  host: RemoteHostPlatform,
  remoteHome: string,
  op: LoomdWindowsHostOp,
  args: readonly string[]
): string {
  return loomdWindowsHostOpCommand(host, loomdRemoteBaseDir(host, remoteHome), op, args)
}

const stagedHostScripts = new WeakMap<LoomdHostTransport, Set<string>>()

/** Content-addressed scripts publish atomically so concurrent readers never see truncated code. */
export async function installLoomdWindowsHostScript(
  target: { conn: LoomdHostTransport; host: RemoteHostPlatform; signal?: AbortSignal },
  baseDir: string
): Promise<void> {
  const scriptPath = loomdWindowsHostScriptPath(target.host, baseDir)
  const staged = stagedHostScripts.get(target.conn) ?? new Set<string>()
  stagedHostScripts.set(target.conn, staged)
  if (staged.has(scriptPath)) {
    return
  }
  // Run staged host-script ops rather than inline code.
  const runOp = async (
    script: string,
    op: LoomdWindowsHostOp,
    args: string[]
  ): Promise<boolean> => {
    const command = loomdWindowsNodeCommandLine(loomdWindowsPinnedNodePath(target.host, baseDir), [
      script,
      op,
      ...args
    ])
    const answer = await execCommand(target.conn, command, {
      wrapCommand: false,
      signal: target.signal
    }).catch((error: unknown) => {
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    return answer.trim().split(/\r?\n/u).at(-1) === LOOMD_WINDOWS_HOST_SCRIPT_PRESENT
  }
  if (!(await runOp(scriptPath, 'script-present', []))) {
    const partial = `${scriptPath}.${randomUUID()}.partial`
    await target.conn.writeFile(partial, LOOMD_WINDOWS_HOST_SCRIPT, {
      hostPlatform: target.host,
      signal: target.signal
    })
    if (!(await runOp(partial, 'script-install', [scriptPath]))) {
      throw new Error(`Could not stage the loomd host script at ${scriptPath}.`)
    }
  }
  staged.add(scriptPath)
}

export function readLoomdWindowsEncodedAnswer(output: string, marker: string): string | null {
  const line = output
    .split(/\r?\n/u)
    .map((candidate) => candidate.trim())
    .findLast((candidate) => candidate === marker || candidate.startsWith(`${marker} `))
  if (line === undefined) {
    return null
  }
  const encoded = line.slice(marker.length).trim()
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {
    return null
  }
  return Buffer.from(encoded, 'base64').toString('utf8')
}
