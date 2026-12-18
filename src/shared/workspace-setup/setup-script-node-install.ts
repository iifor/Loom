import type { SetupScriptImportFileExists, SetupScriptImportFileRead } from './setup-script-imports'
import type { SetupInstallOption } from './setup-script-package-manager-suggestion'
import { parseJsonObject } from './setup-script-import-parsers'
import { isSetupScriptImportFieldWithinLimit } from './setup-script-import-limits'

const PACKAGE_JSON_PATH = 'package.json'
const PACKAGE_MANAGERS = ['pnpm', 'bun', 'yarn', 'npm'] as const
type PackageManagerName = (typeof PACKAGE_MANAGERS)[number]

const PACKAGE_MANAGER_LOCKFILES: readonly { path: string; manager: PackageManagerName }[] = [
  { path: 'pnpm-lock.yaml', manager: 'pnpm' },
  { path: 'bun.lock', manager: 'bun' },
  { path: 'bun.lockb', manager: 'bun' },
  { path: 'yarn.lock', manager: 'yarn' },
  { path: 'package-lock.json', manager: 'npm' },
  { path: 'npm-shrinkwrap.json', manager: 'npm' }
]

// Files each manager leaves in node_modules; bun leaves none.
const INSTALL_MARKERS: readonly { path: string; manager: PackageManagerName }[] = [
  { path: 'node_modules/.modules.yaml', manager: 'pnpm' },
  { path: 'node_modules/.yarn-integrity', manager: 'yarn' },
  { path: 'node_modules/.yarn-state.yml', manager: 'yarn' },
  { path: 'node_modules/.package-lock.json', manager: 'npm' }
]

/** Install commands for a package.json; more than one only when the repo's manager stays ambiguous. */
export async function inspectNodeInstallOptions(
  readFile: SetupScriptImportFileRead,
  fileExists: SetupScriptImportFileExists
): Promise<SetupInstallOption[]> {
  const packageJson = parseJsonObject(await readFile(PACKAGE_JSON_PATH))
  if (!packageJson) {
    return []
  }
  const declared = getPackageManagerName(packageJson.packageManager)
  if (declared) {
    return [installOption(declared, PACKAGE_JSON_PATH)]
  }

  const lockfiles = await filterExisting(PACKAGE_MANAGER_LOCKFILES, fileExists)
  const managers = [...new Set(lockfiles.map((entry) => entry.manager))]
  if (managers.length === 0) {
    return [installOption('npm', PACKAGE_JSON_PATH)]
  }
  const ranked =
    managers.length === 1 ? managers : await rankManagers(managers, readFile, fileExists)
  return ranked.map((manager) =>
    installOption(
      manager,
      lockfiles.find((entry) => entry.manager === manager)?.path ?? PACKAGE_JSON_PATH
    )
  )
}

/** Conflicting lockfiles: one manager when the evidence agrees, otherwise all, documented ones first. */
async function rankManagers(
  managers: PackageManagerName[],
  readFile: SetupScriptImportFileRead,
  fileExists: SetupScriptImportFileExists
): Promise<PackageManagerName[]> {
  const [markers, readme] = await Promise.all([
    filterExisting(INSTALL_MARKERS, fileExists),
    readFile('README.md')
  ])
  const documented = managers.filter((manager) => mentionsManager(readme, manager))
  const installed = managers.filter((manager) => markers.some((m) => m.manager === manager))
  const conclusive = new Set(
    [documented, installed].filter((found) => found.length === 1).map(([manager]) => manager)
  )
  if (conclusive.size === 1) {
    return managers.filter((manager) => conclusive.has(manager))
  }
  return [...new Set([...documented, ...installed, ...managers])]
}

function mentionsManager(readme: string | null, manager: PackageManagerName): boolean {
  // Global installs fetch tools ("npm install -g pnpm"), so they say nothing about the repo.
  const usage = new RegExp(
    `(?:^|[\\s\`$(])${manager} (?:install|i|ci|run|dev|start|test|build)\\b(?![^\\n]*\\s(?:-g|--global)\\b)`,
    'm'
  )
  return readme !== null && usage.test(readme)
}

async function filterExisting<T extends { path: string }>(
  entries: readonly T[],
  fileExists: SetupScriptImportFileExists
): Promise<T[]> {
  const exists = await Promise.all(entries.map((entry) => fileExists(entry.path)))
  return entries.filter((_, index) => exists[index])
}

function installOption(manager: PackageManagerName, file: string): SetupInstallOption {
  return { name: manager, file, setup: `${manager} install` }
}

function getPackageManagerName(value: unknown): PackageManagerName | null {
  if (typeof value !== 'string' || !isSetupScriptImportFieldWithinLimit(value)) {
    return null
  }
  const packageManager = value.trim().toLowerCase()
  return PACKAGE_MANAGERS.find((manager) => packageManager.startsWith(`${manager}@`)) ?? null
}
