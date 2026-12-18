import type { SetupScriptImportFileExists, SetupScriptImportFileRead } from './setup-script-imports'
import type { SetupInstallOption } from './setup-script-package-manager-suggestion'
import { asRecord, parseTomlObject } from './setup-script-import-parsers'

const PYTHON_TOOLS = [
  { name: 'uv', lockfile: 'uv.lock', setup: 'uv sync' },
  { name: 'poetry', lockfile: 'poetry.lock', setup: 'poetry install' },
  { name: 'pdm', lockfile: 'pdm.lock', setup: 'pdm install' },
  { name: 'pipenv', lockfile: 'Pipfile.lock', setup: 'pipenv install --dev' }
] as const

/** Lockfile, then pyproject tool table or Pipfile, then requirements.txt (often just an export of a lock). */
export async function inspectPythonInstallOptions(
  readFile: SetupScriptImportFileRead,
  fileExists: SetupScriptImportFileExists,
  windowsShell: boolean
): Promise<SetupInstallOption[]> {
  const locked = await Promise.all(PYTHON_TOOLS.map((tool) => fileExists(tool.lockfile)))
  const lockedTools = PYTHON_TOOLS.filter((_, index) => locked[index])
  if (lockedTools.length > 0) {
    return lockedTools.map(({ name, lockfile, setup }) => ({ name, file: lockfile, setup }))
  }

  const pyprojectTools = asRecord(parseTomlObject(await readFile('pyproject.toml'))?.tool)
  const declared = PYTHON_TOOLS.find((tool) => asRecord(pyprojectTools?.[tool.name]))
  if (declared) {
    return [{ name: declared.name, file: 'pyproject.toml', setup: declared.setup }]
  }
  if (await fileExists('Pipfile')) {
    return [{ name: 'pipenv', file: 'Pipfile', setup: 'pipenv install --dev' }]
  }
  if (await fileExists('requirements.txt')) {
    return [{ name: 'pip', file: 'requirements.txt', setup: pipSetup(windowsShell) }]
  }
  return []
}

function pipSetup(windowsShell: boolean): string {
  return windowsShell
    ? 'python -m venv .venv\n.venv\\Scripts\\python -m pip install -r requirements.txt'
    : 'python3 -m venv .venv\n.venv/bin/python -m pip install -r requirements.txt'
}
