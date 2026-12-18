import type {
  SetupScriptImportCandidate,
  SetupScriptImportFileExists,
  SetupScriptImportFileRead
} from './setup-script-imports'
import { inspectNodeInstallOptions } from './setup-script-node-install'
import { inspectPythonInstallOptions } from './setup-script-python-install'

export type SetupInstallOption = { name: string; file: string; setup: string }

const SINGLE_TOOL_ECOSYSTEMS: readonly SetupInstallOption[] = [
  { name: 'go', file: 'go.mod', setup: 'go mod download' },
  { name: 'cargo', file: 'Cargo.toml', setup: 'cargo fetch' },
  { name: 'bundler', file: 'Gemfile', setup: 'bundle install' },
  { name: 'composer', file: 'composer.json', setup: 'composer install' }
]

/**
 * One suggestion that installs every ecosystem at the repo root. Several, told apart by `choice`,
 * only when an ecosystem's tool is ambiguous.
 */
export async function inspectPackageManagerSetupCandidates(
  readFile: SetupScriptImportFileRead,
  options: { fileExists?: SetupScriptImportFileExists; windowsShell?: boolean } = {}
): Promise<SetupScriptImportCandidate[]> {
  const fileExists =
    options.fileExists ?? (async (relativePath) => (await readFile(relativePath)) !== null)
  const ecosystems = (
    await Promise.all([
      inspectNodeInstallOptions(readFile, fileExists),
      inspectPythonInstallOptions(readFile, fileExists, options.windowsShell ?? false),
      ...SINGLE_TOOL_ECOSYSTEMS.map(async (option) =>
        (await fileExists(option.file)) ? [option] : []
      )
    ])
  ).filter((ecosystem) => ecosystem.length > 0)
  if (ecosystems.length === 0) {
    return []
  }

  const combinations = ecosystems.reduce<SetupInstallOption[][]>(
    (partials, ecosystem) =>
      partials.flatMap((partial) => ecosystem.map((option) => [...partial, option])),
    [[]]
  )
  return combinations.map((combination) => {
    const choice = combination
      .filter((_, index) => ecosystems[index].length > 1)
      .map((option) => option.name)
      .join(' + ')
    return {
      provider: 'package-manager',
      label: 'package manager',
      files: combination.map((option) => option.file),
      setup: combination.map((option) => option.setup).join('\n'),
      unsupportedFields: [],
      ...(choice ? { choice } : {})
    }
  })
}
