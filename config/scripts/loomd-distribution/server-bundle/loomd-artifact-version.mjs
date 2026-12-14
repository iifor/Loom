import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  LOOMD_VERSION,
  loomdArtifactFilenames
} from '../../../../src/shared/remote-runtime/loomd-distribution/loomd-artifacts.ts'
import { loomdStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/loomd-distribution/loomd-standalone-artifacts.ts'

/** The runtime enters through `.runtime-node`'s executableSha256 string, never its bytes (design D2). */
export function computeLoomdFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? loomdStandaloneArtifactFilenames(target, null)
    : loomdArtifactFilenames(target, null)
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/loomd-distribution/loomd-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/loomd-distribution/loomd-artifacts.ts'
      throw new Error(
        `loomd declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'LOOMD_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    hash.update(readFileSync(artifactPath))
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${LOOMD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}
