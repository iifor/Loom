import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildTasks, runTask } from './check-changed.mjs'

const repo = path.resolve(import.meta.dirname, '../../../..')
const nativeRuntime = 'config/scripts/native-build/node-addons/ensure-native-runtime.mjs'
const rootVitest = 'config/scripts/test-runtime/execution-policy/run-vitest.mjs'
let root

function write(file, source = '') {
  const target = path.join(root, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, source)
}

function context() {
  return {
    root,
    env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' },
    runProcess,
    stepTimeoutMs: 10_000
  }
}

function unitTask(unitTests, transitive = false) {
  return buildTasks(
    root,
    { unitTests, typecheckProjects: [], staticAnalysis: false, checks: [] },
    { files: [], mergeBase: 'base', maxWorkers: '2', transitive }
  )[0]
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'orca-changed-test-'))
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

it('continues later root chunks after a failed chunk, with native runtime as a prerequisite', async () => {
  symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  const files = Array.from(
    { length: 240 },
    (_, index) => `src/${String(index).padStart(3, '0')}-${'a'.repeat(95)}.test.ts`
  )
  for (const file of files) {
    write(file)
  }
  write(
    rootVitest,
    `import { writeFileSync } from 'node:fs'
    if (process.argv.includes(${JSON.stringify(files[0])})) process.exit(42)
    if (process.argv.includes(${JSON.stringify(files.at(-1))})) writeFileSync('last-chunk-ran', '')`
  )
  const task = unitTask({ related: files, colocated: [] })
  write(nativeRuntime)
  const failedChunk = await runTask(task, context())
  const lastChunkMarker = path.join(root, 'last-chunk-ran')
  expect(failedChunk.ok).toBe(false)
  expect(failedChunk.output).toContain('exited with code 42')
  expect(existsSync(lastChunkMarker)).toBe(true)
  rmSync(lastChunkMarker)
  write(nativeRuntime, 'process.exit(43)')
  const failedPrerequisite = await runTask(task, context())
  expect(failedPrerequisite.ok).toBe(false)
  expect(failedPrerequisite.output).toContain('exited with code 43')
  expect(existsSync(lastChunkMarker)).toBe(false)
})
