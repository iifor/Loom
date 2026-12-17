// Runs one capability script: no shell, its own folder, a file in and a file out, and a deadline that
// takes its whole process tree.
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@loom/process-host'
import type * as z from 'zod'
import { errorMessage } from '../../shared/errors/error-message'
import { redactCredentials } from './pipeline-credentials'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import {
  isBunAotExecutable,
  isBunCompiledExecutable
} from '../../shared/runtime/bun-compiled-executable'

const MAX_OUTPUT_BYTES = 10 * 1024 * 1024
const MAX_LOG_BYTES = 8 * 1024

export type PipelineScript = { folder: string; command: readonly string[]; timeoutSeconds: number }

/** `node` runs on the runtime Loom ships, so a script needs no Node install of its own. */
function scriptLaunch(command: readonly string[]): {
  program: string
  args: string[]
  env: NodeJS.ProcessEnv
} {
  const [program, ...args] = command
  if (program !== 'node' || isBunAotExecutable()) {
    return { program, args, env: process.env }
  }
  return {
    program: process.execPath,
    args,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ...(isBunCompiledExecutable() ? { BUN_BE_BUN: '1' } : {})
    }
  }
}

async function readOutput(path: string): Promise<unknown> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) {
    throw new Error('The script wrote no result to LOOM_STEP_OUTPUT.')
  }
  try {
    if ((await file.stat()).size > MAX_OUTPUT_BYTES) {
      throw new Error("The script's result is over 10 MB.")
    }
    return JSON.parse(await file.readFile('utf8'))
  } finally {
    await file.close()
  }
}

async function runScript(script: PipelineScript, extra: NodeJS.ProcessEnv): Promise<void> {
  const { program, args, env } = scriptLaunch(script.command)
  const result = await runProcess(
    {
      program,
      args,
      cwd: script.folder,
      env: { ...env, ...extra },
      timeoutMs: script.timeoutSeconds * 1000,
      terminationBarrier: true,
      maxOutputBytes: MAX_LOG_BYTES,
      captureStdoutAsBytes: true,
      captureStderrAsBytes: true
    },
    'tail'
  )
  if (result.timedOut) {
    throw new Error(`The script was stopped after ${script.timeoutSeconds}s.`)
  }
  if (result.code !== 0) {
    const said = [result.stdoutBytes, result.stderrBytes]
      .map((bytes) => (bytes ? decodeWindowsShellOutput(bytes).trim() : ''))
      .filter(Boolean)
    throw new Error([`The script exited with ${result.code ?? 'a signal'}.`, ...said].join('\n'))
  }
}

/** The script's parsed result, unvalidated; throws with what it printed when it did not succeed. */
async function runPipelineScript(
  script: PipelineScript,
  input: unknown,
  credentials: Record<string, string>
): Promise<unknown> {
  const folder = await mkdtemp(join(tmpdir(), 'loom-pipeline-'))
  try {
    const inputPath = join(folder, 'input.json')
    const outputPath = join(folder, 'output.json')
    await writeFile(inputPath, JSON.stringify(input), { mode: 0o600 })
    await runScript(script, {
      ...credentials,
      LOOM_STEP_INPUT: inputPath,
      LOOM_STEP_OUTPUT: outputPath
    })
    return await readOutput(outputPath)
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** The result as `output` reads it. Nothing the script printed or returned keeps a credential. */
export async function runCheckedPipelineScript<T>(
  script: PipelineScript,
  input: unknown,
  output: z.ZodType<T>,
  credentials: Record<string, string>
): Promise<T> {
  try {
    const raw = await runPipelineScript(script, input, credentials)
    const read = output.safeParse(redactCredentials(raw, credentials))
    if (!read.success) {
      const issue = read.error.issues[0]
      throw new Error(`${issue.path.join('.') || 'result'}: ${issue.message}`)
    }
    return read.data
  } catch (error) {
    // No `cause`: the original may hold a credential the script printed.
    throw new Error(redactCredentials(errorMessage(error), credentials))
  }
}
