import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  LOOMD_MOBILE_WEB_MANIFEST,
  LOOMD_SERVER_TARGET_FILENAME,
  LOOMD_VERSION,
  loomdArtifactFilenames,
  loomdMobileWebAssetFilenames
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { loomdStandaloneArtifactFilenames } from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-artifacts'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { loomdAgentBrowserNativeName } from '../../../shared/remote-runtime/loomd-distribution/loomd-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readLoomdArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listLoomdArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${LOOMD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listLoomdArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  const standaloneBin = (await pathExists('loomd.exe'))
    ? 'loomd.exe'
    : (await pathExists('loomd'))
      ? 'loomd'
      : null
  if (standaloneBin) {
    if (await pathExists(LOOMD_SERVER_TARGET_FILENAME)) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse((await readFile(join(directory, LOOMD_SERVER_TARGET_FILENAME), 'utf8')).trim())
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = loomdAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const mobileWebAssets = (await pathExists(LOOMD_MOBILE_WEB_MANIFEST))
        ? loomdMobileWebAssetFilenames(
            await readFile(join(directory, LOOMD_MOBILE_WEB_MANIFEST), 'utf8')
          )
        : null
      const filenames = loomdStandaloneArtifactFilenames(target, mobileWebAssets)
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return filenames
    }
    const exeSuffix = standaloneBin.endsWith('.exe') ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/loom-terminal-host${exeSuffix}`,
      `bin/loom-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, LOOMD_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = loomdAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = loomdArtifactFilenames(
    target,
    (await pathExists(LOOMD_MOBILE_WEB_MANIFEST))
      ? loomdMobileWebAssetFilenames(
          await readFile(join(directory, LOOMD_MOBILE_WEB_MANIFEST), 'utf8')
        )
      : null
  )
  if (await pathExists(browser)) {
    filenames.push(browser)
  }
  return filenames
}
