import { expect, it } from 'vitest'
import { inspectSetupScriptImportCandidates } from './setup-script-imports'

async function detect(files: Record<string, string>, windowsShell = false): Promise<string[]> {
  const candidates = await inspectSetupScriptImportCandidates(async (path) => files[path] ?? null, {
    windowsShell
  })
  return candidates.map((candidate) => candidate.setup)
}

const conflict = { 'package.json': '{}', 'pnpm-lock.yaml': 'x', 'package-lock.json': '{}' }

it('settles conflicting lockfiles only on evidence that agrees', async () => {
  expect(await detect(conflict)).toEqual(['pnpm install', 'npm install'])
  expect(await detect({ ...conflict, 'node_modules/.package-lock.json': '{}' })).toEqual([
    'npm install'
  ])
  expect(
    await detect({ ...conflict, 'README.md': '```\nnpm install -g pnpm\npnpm install\n```' })
  ).toEqual(['pnpm install'])
  expect(
    await detect({
      ...conflict,
      'README.md': 'Run `npm install`.',
      'node_modules/.modules.yaml': 'x'
    })
  ).toEqual(['npm install', 'pnpm install'])
})

it('combines ecosystems and writes venv commands for the shell that runs them', async () => {
  expect(await detect({ 'package.json': '{}', 'yarn.lock': 'x', 'go.mod': 'module x' })).toEqual([
    'yarn install\ngo mod download'
  ])
  expect(await detect({ 'uv.lock': 'x', 'requirements.txt': 'x' })).toEqual(['uv sync'])
  expect(await detect({ 'pyproject.toml': '[tool.poetry]\nname = "x"' })).toEqual([
    'poetry install'
  ])
  expect(await detect({ 'requirements.txt': 'x' })).toEqual([
    'python3 -m venv .venv\n.venv/bin/python -m pip install -r requirements.txt'
  ])
  expect(await detect({ 'requirements.txt': 'x' }, true)).toEqual([
    'python -m venv .venv\n.venv\\Scripts\\python -m pip install -r requirements.txt'
  ])
})
