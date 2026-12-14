#!/usr/bin/env node
// Guard that verifies shipped production JS (out/main, out/preload, out/renderer, and the loomd
// server bundle) contains none of the test-only seam symbols from production-test-seam-symbols.mjs.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PRODUCTION_TEST_SEAM_SYMBOLS } from './production-test-seam-symbols.mjs'

const JS_FILE_RE = /\.(?:c?js|mjs)$/
const PRELOAD_FOLDED_ORACLE_RE = /\blayoutCacheOracle\s*:\s*(?:false|!1)\b/

/** Electron-vite defaults to production unless --mode / -m selects a non-production mode (e.g. e2e). */
export function isProductionElectronViteBuild(argv = process.argv.slice(2)) {
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--mode' || arg === '-m') {
      const next = argv[index + 1]
      return !next || next === 'production'
    }
    if (arg.startsWith('--mode=')) {
      return arg.slice('--mode='.length) === 'production'
    }
    if (arg.startsWith('-m=')) {
      return arg.slice('-m='.length) === 'production'
    }
  }
  return true
}

function collectJsFiles(targetPath) {
  if (!existsSync(targetPath)) {
    return []
  }
  const stat = statSync(targetPath)
  if (stat.isFile()) {
    return JS_FILE_RE.test(targetPath) ? [targetPath] : []
  }
  const files = []
  const stack = [targetPath]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile() && JS_FILE_RE.test(entry.name)) {
        files.push(fullPath)
      }
    }
  }
  files.sort()
  return files
}

function formatExcerpt(source, index, symbolLength) {
  const start = Math.max(0, index - 50)
  const end = Math.min(source.length, index + symbolLength + 50)
  return source.slice(start, end).replaceAll('\n', '\\n').replaceAll('\r', '')
}

export function scanFilesForTestSeams(filePaths, symbols = PRODUCTION_TEST_SEAM_SYMBOLS) {
  const violations = []
  for (const file of filePaths) {
    const source = readFileSync(file, 'utf8')
    for (const symbol of symbols) {
      const index = source.indexOf(symbol)
      if (index !== -1) {
        violations.push({
          file,
          symbol,
          excerpt: formatExcerpt(source, index, symbol.length)
        })
      }
    }
  }
  return violations
}

export function verifyProductionTestSeamsInTarget(
  targetPath,
  label,
  { root = process.cwd(), symbols = PRODUCTION_TEST_SEAM_SYMBOLS, checkPreloadFold = false } = {}
) {
  const files = collectJsFiles(targetPath)
  if (files.length === 0) {
    throw new Error(
      `[production-test-seams] ${label}: no shipped JS files found at ${relative(root, targetPath) || targetPath}`
    )
  }
  const violations = scanFilesForTestSeams(files, symbols)
  if (checkPreloadFold) {
    const preloadEntry = join(targetPath, 'index.js')
    if (!existsSync(preloadEntry)) {
      throw new Error(
        `[production-test-seams] ${label}: missing ${relative(root, preloadEntry) || preloadEntry}`
      )
    }
    const preloadSource = readFileSync(preloadEntry, 'utf8')
    if (!PRELOAD_FOLDED_ORACLE_RE.test(preloadSource)) {
      violations.push({
        file: preloadEntry,
        symbol: 'layoutCacheOracle (expected compile-time false in preload)',
        excerpt: 'layoutCacheOracle was not folded to false in out/preload/index.js'
      })
    }
  }
  if (violations.length > 0) {
    const details = violations
      .map(
        (v) => `  - [${v.symbol}] in ${relative(root, v.file) || v.file}\n    ...${v.excerpt}...`
      )
      .join('\n')
    throw new Error(
      `[production-test-seams] ${label}: found ${violations.length} test-only seam(s) in shipped production JS:\n${details}`
    )
  }
  console.log(
    `[production-test-seams] ${label}: clean (${files.length} JS file(s), ${symbols.length} symbols checked)`
  )
  return { fileCount: files.length, symbolCount: symbols.length }
}

function runNodeScript(root, scriptRelativePath, env = process.env) {
  execFileSync(process.execPath, [join(root, scriptRelativePath)], {
    cwd: root,
    stdio: 'inherit',
    env
  })
}

function verifyAllTargets(root, loomdPath) {
  const targets = [
    { path: join(root, 'out', 'main'), label: 'out/main' },
    { path: join(root, 'out', 'preload'), label: 'out/preload', checkPreloadFold: true },
    { path: join(root, 'out', 'renderer'), label: 'out/renderer' },
    { path: loomdPath, label: 'loomd server bundle' }
  ]
  const failures = []
  for (const target of targets) {
    try {
      verifyProductionTestSeamsInTarget(target.path, target.label, {
        root,
        checkPreloadFold: Boolean(target.checkPreloadFold)
      })
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join('\n\n'))
  }
}

async function buildAndVerifyAll(root) {
  const cleanEnv = { ...process.env }
  delete cleanEnv.LOOM_E2E_BUILD
  delete cleanEnv.VITE_EXPOSE_STORE

  runNodeScript(
    root,
    'config/scripts/workspace-package-build/build-workspace-packages.mjs',
    cleanEnv
  )
  runNodeScript(
    root,
    'config/scripts/development/launch/run-electron-vite-targets-in-parallel.mjs',
    cleanEnv
  )

  const tempLoomdDir = mkdtempSync(join(tmpdir(), 'loom-prod-seams-loomd-'))
  try {
    const loomdOutfile = join(tempLoomdDir, 'loomd.js')
    const loomdBuildModule = pathToFileURL(
      join(root, 'config/scripts/loomd-distribution/server-bundle/loomd-entry-build.mjs')
    ).href
    execFileSync(
      process.execPath,
      [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        '--input-type=module',
        '-e',
        `const { buildLoomdEntry } = await import(${JSON.stringify(loomdBuildModule)}); await buildLoomdEntry(${JSON.stringify(loomdOutfile)});`
      ],
      { cwd: root, stdio: 'inherit', env: cleanEnv }
    )
    verifyAllTargets(root, loomdOutfile)
  } finally {
    rmSync(tempLoomdDir, { recursive: true, force: true })
  }
}

function argumentValue(argv, flag) {
  const index = argv.indexOf(flag)
  return index === -1 ? null : (argv[index + 1] ?? null)
}

async function main() {
  const argv = process.argv.slice(2)
  const root = process.cwd()
  if (argv.includes('--build')) {
    await buildAndVerifyAll(root)
    return
  }
  const loomdPath = argumentValue(argv, '--loomd') ?? join(root, 'out', 'loomd', 'loomd.js')
  verifyAllTargets(root, resolve(root, loomdPath))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
