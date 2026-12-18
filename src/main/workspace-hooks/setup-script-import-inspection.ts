import { readFile, stat } from 'node:fs/promises'
import {
  inspectSetupScriptImportCandidates,
  type SetupScriptImportCandidate
} from '../../shared/workspace-setup/setup-script-imports'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { joinWorktreeRelativePath } from '../runtime/files/paths/runtime-relative-paths'
import { isWslPath } from '../wsl/filesystem/unc-path-access'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

/** Reads setup candidates from a repo on this machine; callers rule out SSH and stopped-distro repos. */
export function inspectLocalSetupScriptImports(
  repoPath: string
): Promise<SetupScriptImportCandidate[]> {
  const resolve = (relativePath: string): string =>
    windowsFsPath(joinWorktreeRelativePath(repoPath, relativePath))
  const warnUnlessMissing = (error: unknown): void => {
    if (!isENOENT(error)) {
      console.warn('[hooks] Failed to inspect setup script import candidate:', error)
    }
  }
  return inspectSetupScriptImportCandidates(
    async (relativePath) => {
      try {
        return await readFile(resolve(relativePath), 'utf-8')
      } catch (error) {
        warnUnlessMissing(error)
        return null
      }
    },
    {
      // Lockfiles often exceed the import read limit, so existence must not depend on reading them.
      fileExists: async (relativePath) => {
        try {
          return !(await stat(resolve(relativePath))).isDirectory()
        } catch (error) {
          warnUnlessMissing(error)
          return false
        }
      },
      windowsShell: process.platform === 'win32' && !isWslPath(repoPath)
    }
  )
}
