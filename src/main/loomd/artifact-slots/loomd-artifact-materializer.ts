import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import {
  LOOMD_MOBILE_WEB_DIR,
  LOOMD_MOBILE_WEB_MANIFEST,
  LOOMD_NODE_RUNTIME_MARKER_FILENAME,
  LOOMD_SERVER_TARGET_FILENAME,
  LOOMD_TEMPLATE_MANIFEST_FILENAME,
  LOOMD_TEMPLATE_TARGETS_DIR,
  LOOMD_VERSION_FILENAME,
  compareCodeUnits,
  isLoomdMobileWebAssetPath
} from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { findLoomdCachePath } from '../../node-runtime/loomd-cache-path'
import type { PinnedRuntimeMaterializeOptions } from '../../node-runtime/pinned-runtime-materializer'
import { readLoomdArtifactVerificationRecord } from './loomd-artifact-verification-record'
import { loomdArtifactSlotName } from './loomd-artifact-slot-name'
import {
  isCompleteArtifact,
  rememberVerification,
  sameHashes,
  signSlot,
  slotMatchesRecord,
  verifiedArtifactIdentity
} from './loomd-artifact-source-verification'
import {
  resolveExpectedTemplateSha256,
  resolveTemplateArtifactSources
} from './loomd-template-sources'
import {
  isStandaloneBunTemplateManifest,
  LoomdTemplateManifestSchema,
  resolveManifestTarget,
  type LoomdTemplateManifest
} from './loomd-template-manifest'
import { LoomdArtifactsUnavailableError } from '../diagnostics/loomd-host-unavailable'

type MaterializeOptions = PinnedRuntimeMaterializeOptions & {
  templateDir?: string
  cacheRoot?: string
  /** WSL wake only: trust recorded stat signatures instead of rehashing bytes. */
  trustVerificationRecord?: boolean
}

const materializations = new Map<string, Promise<string>>()
// Retain handed-out slots: concurrent deployments may still be reading them.
const materializedVersions = new Set<string>()

export function materializedLoomdArtifactVersions(): ReadonlySet<string> {
  return materializedVersions
}

/** Reference the runtime separately from the verified slot. */
export async function materializeLoomdArtifact(
  target: NodeRuntimeTarget,
  options: MaterializeOptions = {}
): Promise<string> {
  options.signal?.throwIfAborted()
  const templateDir = options.templateDir ?? resolveLoomdTemplateDir()
  const cacheRoot =
    options.cacheRoot ?? join(getAppEnvironment().getPath('userData'), 'loomd-artifacts')
  const trustVerificationRecord = options.trustVerificationRecord === true
  // SSH/local callers must not join fills that trust verification records.
  const key = `${templateDir}\0${cacheRoot}\0${target}\0${trustVerificationRecord}`
  const existing = materializations.get(key)
  if (existing) {
    return waitForPromiseWithSignal(existing, options.signal)
  }
  // Cancellation detaches one caller; the bounded cache fill still serves other deployments.
  const pending = assembleLoomdArtifact({
    templateDir,
    cacheRoot,
    target,
    trustVerificationRecord
  }).finally(() => materializations.delete(key))
  materializations.set(key, pending)
  return waitForPromiseWithSignal(pending, options.signal)
}

export async function assembleLoomdArtifact(args: {
  templateDir: string
  cacheRoot: string
  target: NodeRuntimeTarget
  manifest?: LoomdTemplateManifest
  now?: () => number
  /** Disabled for SSH/local serve: hash every launch without reading/writing records. */
  trustVerificationRecord?: boolean
}): Promise<string> {
  const trust = args.trustVerificationRecord === true
  const manifest = args.manifest ?? (await readTemplateManifest(args.templateDir))
  const mobileWebAssets = templateMobileWebAssets(manifest)
  const sources = resolveTemplateArtifactSources(
    args.templateDir,
    args.target,
    manifest,
    mobileWebAssets
  )
  const expected = resolveExpectedTemplateSha256(args.target, manifest, mobileWebAssets)
  const targetRoot = join(args.cacheRoot, args.target)
  const nowMs = (args.now ?? Date.now)()
  const record = trust ? await readLoomdArtifactVerificationRecord(targetRoot) : null
  const identity = await verifiedArtifactIdentity(sources, expected, record, nowMs, trust)
  await verifyTemplateMarkers(args.templateDir, args.target, manifest)
  const { fullVersion, sourceHashes } = identity
  const recordedSlot =
    record && record.contentDigest === identity.contentDigest && sameHashes(record, sourceHashes)
      ? record.slot
      : null
  let slotFromRecord = false
  const cached = await findLoomdCachePath(
    (attempt) => join(targetRoot, loomdArtifactSlotName(fullVersion, attempt)),
    async (path) => {
      slotFromRecord = await slotMatchesRecord(path, fullVersion, sources, recordedSlot, nowMs)
      return slotFromRecord || isCompleteArtifact(path, fullVersion, sources, sourceHashes)
    }
  )
  const targetDir = cached.path
  materializedVersions.add(fullVersion)
  if (cached.verified) {
    const now = new Date()
    await utimes(targetDir, now, now).catch(() => undefined)
    if (trust) {
      const slot = slotFromRecord ? recordedSlot : await signSlot(targetDir, sources, nowMs)
      await rememberVerification(targetRoot, record, identity, slot)
    }
    return targetDir
  }
  await mkdir(targetRoot, { recursive: true })
  const stagingDir = join(targetRoot, `.staging-${process.pid}-${randomUUID()}`)
  try {
    for (const source of sources) {
      const destination = join(stagingDir, source.filename)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(source.path, destination)
      if (source.executable && !args.target.startsWith('win32-')) {
        await chmod(destination, 0o755)
      }
    }
    await writeFile(join(stagingDir, LOOMD_VERSION_FILENAME), `${fullVersion}\n`, { mode: 0o600 })
    if (!(await isCompleteArtifact(stagingDir, fullVersion, sources, sourceHashes))) {
      throw new Error('Loomd artifact sources changed while copying')
    }
    try {
      await rename(stagingDir, targetDir)
    } catch (error) {
      if (!(await isCompleteArtifact(targetDir, fullVersion, sources, sourceHashes))) {
        throw new Error(`Loomd artifact cache entry is unavailable or corrupted: ${targetDir}`, {
          cause: error
        })
      }
    }
    if (trust) {
      // Fresh copies are unsettled, so the next launch must hash again.
      await rememberVerification(targetRoot, record, identity, null)
    }
    return targetDir
  } finally {
    await rm(stagingDir, { recursive: true, force: true })
  }
}

/** Read asset names from the verified template manifest without extra WSL-wake file reads. */
function templateMobileWebAssets(manifest: LoomdTemplateManifest): string[] {
  const prefix = `${LOOMD_MOBILE_WEB_DIR}/`
  const assets = Object.keys(manifest.commonSha256).filter(
    (filename) => filename.startsWith(prefix) && filename !== LOOMD_MOBILE_WEB_MANIFEST
  )
  // Asset names become slot copy destinations; reject paths that escape.
  const unsafe = assets.find(
    (filename) => !isLoomdMobileWebAssetPath(filename.slice(prefix.length))
  )
  if (unsafe) {
    throw new Error(`Packaged loomd template names an unsafe page asset: ${unsafe}`)
  }
  return assets.sort(compareCodeUnits)
}

async function readTemplateManifest(templateDir: string): Promise<LoomdTemplateManifest> {
  return LoomdTemplateManifestSchema.parse(
    JSON.parse(await readFile(join(templateDir, LOOMD_TEMPLATE_MANIFEST_FILENAME), 'utf8'))
  )
}

async function verifyTemplateMarkers(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: LoomdTemplateManifest
): Promise<void> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, LOOMD_TEMPLATE_TARGETS_DIR, resolvedTarget)
  if (
    (await readFile(join(targetDir, LOOMD_SERVER_TARGET_FILENAME), 'utf8')).trim() !==
    resolvedTarget
  ) {
    throw new Error(`Packaged loomd template target identity does not match ${resolvedTarget}`)
  }
  if (isStandaloneBunTemplateManifest(manifest)) {
    return
  }
  // Match this client’s runtime pin: it is the runtime the client will upload.
  const runtimeReference = await readFile(
    join(targetDir, LOOMD_NODE_RUNTIME_MARKER_FILENAME),
    'utf8'
  )
  if (runtimeReference.trim() !== pinnedNodeRuntimeAsset(target).executableSha256) {
    throw new Error(`Packaged loomd template ${target} does not reference the pinned Node`)
  }
}

export function getLoomdTemplateCandidates(): string[] {
  const candidates: string[] = []
  if (process.env.LOOM_LOOMD_TEMPLATE_PATH) {
    candidates.push(process.env.LOOM_LOOMD_TEMPLATE_PATH)
  }
  if (process.resourcesPath) {
    candidates.push(join(process.resourcesPath, 'loomd-template'))
  }
  const appPath = getAppEnvironment().getAppPath()
  candidates.push(
    join(appPath, 'out', 'loomd-template'),
    join(appPath, 'resources', 'loomd-template')
  )
  return [...new Set(candidates)]
}

export function hasLoomdTemplate(): boolean {
  return getLoomdTemplateCandidates().some((candidate) => existsSync(candidate))
}

function resolveLoomdTemplateDir(): string {
  const found = getLoomdTemplateCandidates().find((candidate) => existsSync(candidate))
  if (!found) {
    throw new LoomdArtifactsUnavailableError('The packaged loomd deployment template is missing')
  }
  return found
}

export function resetLoomdArtifactMaterializationsForTests(): void {
  materializations.clear()
}
