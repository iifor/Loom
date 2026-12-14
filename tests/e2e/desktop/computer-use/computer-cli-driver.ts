import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createElectronHomeIsolation } from '../electron-fixtures/electron-home-isolation'

const execFileAsync = promisify(execFile)
const RUNTIME_METADATA_FILE = 'loom-runtime.json'
let loomDevUserDataPath: string | null = null
let loomServeProcess: ChildProcess | null = null
let loomServeStdout = ''
let loomServeStderr = ''

export type CliResult = {
  stdout: string
  stderr: string
}

type RunLoomCliOptions = {
  retryMissingRuntimeMetadata?: boolean
}

export async function runLoomCli(
  args: string[],
  options: RunLoomCliOptions = {}
): Promise<CliResult> {
  try {
    return await runLoomCliOnce(args)
  } catch (error) {
    if (
      options.retryMissingRuntimeMetadata !== false &&
      isMissingRuntimeMetadataError(args, error)
    ) {
      // Windows can lose the dev runtime while launching the fixture app; reopen once before the desktop action.
      await ensureLoomRuntimeLaunched()
      return await runLoomCliOnce(args)
    }
    throw error
  }
}

async function runLoomCliOnce(args: string[]): Promise<CliResult> {
  const devCli = join(process.cwd(), 'config/scripts/development/launch/loom-dev.mjs')
  const command = process.env.LOOM_COMPUTER_CLI ?? process.execPath
  const cliArgs = process.env.LOOM_COMPUTER_CLI ? args : [devCli, ...args]
  const env = process.env.LOOM_COMPUTER_CLI
    ? { ...process.env }
    : await createComputerE2ERuntimeEnv()
  try {
    const result = await execFileAsync(command, cliArgs, {
      env,
      maxBuffer: 20 * 1024 * 1024
    })
    return { stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error && typeof error === 'object' && 'stdout' in error && 'stderr' in error) {
      const output = error as { message: string; stdout: string; stderr: string }
      throw new Error(`${output.message}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`)
    }
    throw error
  }
}

export async function ensureLoomRuntimeLaunched(): Promise<void> {
  if (!process.env.LOOM_COMPUTER_CLI && process.platform === 'win32') {
    await ensureLoomRuntimeServed()
    return
  }
  await runLoomCli(['open', '--json'], { retryMissingRuntimeMetadata: false })
  await waitForLoomRuntimeReady()
}

export async function stopLoomRuntime(): Promise<void> {
  const processToStop = loomServeProcess
  if (!processToStop?.pid) {
    return
  }
  loomServeProcess = null
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(processToStop.pid), '/T', '/F'])
    } catch {
      // The foreground test runtime may already have exited.
    }
    return
  }
  processToStop.kill()
}

export function parseJsonOutput<T>(stdout: string): T {
  return JSON.parse(stdout) as T
}

async function getComputerE2eLoomDevUserDataPath(): Promise<string> {
  if (!loomDevUserDataPath) {
    // Use a fresh profile so a retained dev runtime cannot execute stale provider code.
    loomDevUserDataPath = await mkdtemp(join(tmpdir(), 'loom-computer-runtime-'))
  }
  return loomDevUserDataPath
}

async function waitForLoomRuntimeReady(): Promise<void> {
  const userDataPath = await getComputerE2eLoomDevUserDataPath()
  const metadataPath = join(userDataPath, RUNTIME_METADATA_FILE)
  const deadline = Date.now() + 15000
  let lastError: unknown = null

  while (Date.now() < deadline) {
    try {
      await access(metadataPath)
      const status = parseJsonOutput<{
        result: { runtime: { reachable: boolean } }
      }>((await runLoomCli(['status', '--json'], { retryMissingRuntimeMetadata: false })).stdout)
      if (status.result.runtime.reachable) {
        return
      }
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }

  const detail = [
    lastError instanceof Error ? `Last error: ${lastError.message}` : null,
    loomServeStdout.trim() ? `serve stdout: ${loomServeStdout.trim()}` : null,
    loomServeStderr.trim() ? `serve stderr: ${loomServeStderr.trim()}` : null
  ]
    .filter(Boolean)
    .join(' ')
  throw new Error(`Loom runtime metadata was not ready at ${metadataPath}.${detail}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function ensureLoomRuntimeServed(): Promise<void> {
  if (!loomServeProcess || loomServeProcess.exitCode !== null) {
    const devCli = join(process.cwd(), 'config/scripts/development/launch/loom-dev.mjs')
    const env = await createComputerE2ERuntimeEnv()
    loomServeStdout = ''
    loomServeStderr = ''
    loomServeProcess = spawn(process.execPath, [devCli, 'serve', '--no-pairing', '--json'], {
      env,
      windowsHide: true
    })
    loomServeProcess.stdout?.on('data', (chunk) => {
      loomServeStdout += String(chunk)
    })
    loomServeProcess.stderr?.on('data', (chunk) => {
      loomServeStderr += String(chunk)
    })
    loomServeProcess.once('exit', () => {
      loomServeProcess = null
    })
    process.once('exit', () => {
      loomServeProcess?.kill()
    })
  }
  await waitForLoomRuntimeReady()
}

async function createComputerE2ERuntimeEnv(): Promise<NodeJS.ProcessEnv> {
  const userDataDir =
    process.env.LOOM_DEV_USER_DATA_PATH ?? (await getComputerE2eLoomDevUserDataPath())
  // Strip ELECTRON_RUN_AS_NODE or the Electron child runs as plain Node.
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...inheritedEnv } = process.env
  void _electronRunAsNode
  const isolation = createElectronHomeIsolation({
    inheritedEnv,
    launchEnv: {},
    extraEnv: {},
    userDataDir
  })
  return {
    ...isolation.env,
    // Keep CLI and Electron on the same runtime metadata while fixture HOME/Codex isolation remains in force.
    LOOM_DEV_USER_DATA_PATH: userDataDir
  }
}

function isMissingRuntimeMetadataError(args: string[], error: unknown): boolean {
  if (args[0] !== 'computer') {
    return false
  }
  if (!error || typeof error !== 'object' || !('message' in error)) {
    return false
  }
  const message = String((error as { message?: unknown }).message)
  return (
    message.includes('"code": "runtime_unavailable"') &&
    message.includes('Could not read Loom runtime metadata')
  )
}
