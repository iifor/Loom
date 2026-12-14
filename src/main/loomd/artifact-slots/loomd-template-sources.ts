import { dirname, join } from 'node:path'
import {
  LOOMD_TEMPLATE_TARGETS_DIR,
  isLoomdExecutableArtifact,
  loomdArtifactFilenames,
  loomdTemplateCommonFilenames,
  loomdTemplatePackagedRipgrep,
  loomdTemplateTargetFilenames
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import {
  loomdStandaloneArtifactFilenames,
  loomdStandaloneTemplateCommonFilenames,
  loomdStandaloneTemplateTargetFilenames
} from '../../../shared/remote-runtime/loomd-distribution/loomd-standalone-artifacts'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { ArtifactSource, ExpectedSha256 } from './loomd-artifact-source-verification'
import {
  isStandaloneBunTemplateManifest,
  resolveManifestTarget,
  type LoomdTemplateManifest
} from './loomd-template-manifest'
import { LoomdHostUnsupportedError } from '../diagnostics/loomd-host-unavailable'

export function resolveTemplateArtifactSources(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: LoomdTemplateManifest,
  mobileWebAssets: readonly string[]
): ArtifactSource[] {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, LOOMD_TEMPLATE_TARGETS_DIR, resolvedTarget)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new LoomdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Loom server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new LoomdHostUnsupportedError(`Packaged loomd template does not support ${target}`)
  }
  const packagedRipgrep = loomdTemplatePackagedRipgrep(
    manifest.schemaVersion,
    resolvedTarget,
    targetManifest.packagedRipgrep
  )
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const shared = manifest.packagedCommonPaths
  const targetFiles = new Set(
    standalone
      ? loomdStandaloneTemplateTargetFilenames(resolvedTarget)
      : loomdTemplateTargetFilenames(resolvedTarget)
  )
  const allFilenames = standalone
    ? loomdStandaloneArtifactFilenames(resolvedTarget, mobileWebAssets)
    : loomdArtifactFilenames(resolvedTarget, mobileWebAssets)
  const required = allFilenames.map((filename) => {
    const rel = shared && Object.hasOwn(shared, filename) ? shared[filename] : undefined
    const root =
      rel || filename === packagedRipgrep
        ? dirname(templateDir)
        : targetFiles.has(filename)
          ? targetDir
          : templateDir
    return {
      filename,
      path: join(root, ...(rel ?? filename).split('/')),
      executable: isLoomdExecutableArtifact(filename)
    }
  })
  if (!targetManifest.browserName) {
    return required
  }
  return [
    ...required,
    {
      filename: targetManifest.browserName,
      path: join(
        targetManifest.packagedBrowser ? dirname(templateDir) : targetDir,
        targetManifest.browserName
      ),
      executable: true
    }
  ]
}

export function resolveExpectedTemplateSha256(
  target: NodeRuntimeTarget,
  manifest: LoomdTemplateManifest,
  mobileWebAssets: readonly string[]
): Map<string, ExpectedSha256> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new LoomdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Loom server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new LoomdHostUnsupportedError(`Packaged loomd template does not support ${target}`)
  }
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const expected = new Map<string, ExpectedSha256>()
  const commonFiles = standalone
    ? loomdStandaloneTemplateCommonFilenames(mobileWebAssets)
    : loomdTemplateCommonFilenames(mobileWebAssets)
  for (const filename of commonFiles) {
    const sha256 = manifest.commonSha256[filename]
    if (!sha256) {
      throw new Error(`Packaged loomd template manifest omits ${filename}`)
    }
    expected.set(filename, { sha256, label: `loomd template ${filename}` })
  }
  const targetFiles = standalone
    ? loomdStandaloneTemplateTargetFilenames(resolvedTarget)
    : loomdTemplateTargetFilenames(resolvedTarget)
  for (const filename of targetFiles) {
    const sha256 = targetManifest.files[filename]
    if (!sha256) {
      throw new Error(`Packaged loomd template manifest omits ${target} ${filename}`)
    }
    expected.set(filename, { sha256, label: `${target} ${filename}` })
  }
  if (targetManifest.browserName && targetManifest.browserSha256) {
    if (expected.has(targetManifest.browserName)) {
      throw new Error(`Packaged loomd template ${target} browser name collides with a slot file`)
    }
    expected.set(targetManifest.browserName, {
      sha256: targetManifest.browserSha256,
      label: `${target} browser`
    })
  }
  return expected
}
