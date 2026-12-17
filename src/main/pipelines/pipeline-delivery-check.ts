// Checks a reported result against what is really there: the files exist inside the work's own folders,
// the code is committed. What passes is named by a digest, which is what the owner says yes to.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type {
  PipelineDeliveryFile,
  PipelineDeliveryFileContent,
  PipelineDeliveryResult
} from '../../shared/pipelines/pipeline-delivery'
import type { PipelineDeliveryReport } from '../../shared/pipelines/pipeline-delivery-report'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { readDeliveryCheckout, readDeliveryCode } from './pipeline-delivery-workspace'
import type { DeliveryRecord } from './pipeline-rows'

const IMAGE_MAX = 10 * 1024 * 1024
const TEXT_MAX = 200 * 1024
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** The file `named` really is, or null when it is missing, not a file, or outside both folders. */
export async function findDeliveryFile(
  named: string,
  folders: readonly string[]
): Promise<{ path: string; name: string; size: number } | null> {
  for (const folder of folders) {
    const root = await realpath(folder).catch(() => null)
    const path = root && (await realpath(resolve(root, named)).catch(() => null))
    if (!root || !path) {
      continue
    }
    const name = relative(root, path)
    if (!name || name === '..' || name.startsWith(`..${sep}`) || isAbsolute(name)) {
      continue
    }
    const found = await stat(path)
    if (found.isFile()) {
      return { path, name: name.split(sep).join('/'), size: found.size }
    }
  }
  return null
}

/** Those of `named` that are really in `folders`, as they are now. */
export async function readDeliveryFiles(
  named: readonly string[],
  folders: readonly string[]
): Promise<PipelineDeliveryFile[]> {
  const files: PipelineDeliveryFile[] = []
  for (const name of named) {
    const found = await findDeliveryFile(name, folders)
    if (found) {
      files.push({ ...found, title: '', sha256: await hashFile(found.path) })
    }
  }
  return files
}

const digestOf = (
  commit: string | null,
  files: readonly Pick<PipelineDeliveryFile, 'path' | 'sha256'>[]
): string =>
  createHash('sha256')
    .update(JSON.stringify([commit, ...files.map(({ path, sha256 }) => [path, sha256])]))
    .digest('hex')

export async function checkDeliveryReport(
  runtime: LoomRuntimeService,
  delivery: Pick<DeliveryRecord, 'config' | 'workspace' | 'folder'>,
  report: PipelineDeliveryReport
): Promise<{ ok: true; result: PipelineDeliveryResult } | { ok: false; errors: string[] }> {
  const errors: string[] = []
  const folders = [delivery.folder, delivery.workspace?.path].flatMap((path) => path ?? [])
  const read = async (named: string, title = ''): Promise<PipelineDeliveryFile | null> => {
    const found = await findDeliveryFile(named, folders)
    if (!found) {
      errors.push(`${named}: there is no such file in the workspace or the work folder.`)
      return null
    }
    return { ...found, title, sha256: await hashFile(found.path) }
  }
  const files: PipelineDeliveryFile[] = []
  for (const { path, title } of report.files) {
    const file = await read(path, title)
    if (file) {
      files.push(file)
    }
  }
  const evidence: PipelineDeliveryFile[] = []
  const acceptance: PipelineDeliveryResult['acceptance'] = []
  for (const answer of report.acceptance) {
    const cited: number[] = []
    for (const path of answer.evidence) {
      const file = await read(path)
      if (file) {
        const known = evidence.findIndex((entry) => entry.path === file.path)
        cited.push(known === -1 ? evidence.push(file) - 1 : known)
      }
    }
    acceptance.push({ ...answer, evidence: cited })
  }
  const checkout = await readDeliveryCheckout(runtime, delivery)
  if (checkout && checkout.uncommitted.length > 0) {
    errors.push(
      `Commit or remove what git status still shows: ${checkout.uncommitted.slice(0, 20).join(', ')}`
    )
  }
  const code = checkout && (await readDeliveryCode(runtime, delivery, checkout.commit))
  if (!code && files.length === 0) {
    errors.push('Nothing was made: there is neither a new commit nor a file in files.')
  }
  if (errors.length > 0) {
    return { ok: false, errors }
  }
  return {
    ok: true,
    result: {
      summary: report.summary,
      acceptance: acceptance.toSorted((a, b) => a.criterion - b.criterion),
      evidence,
      files,
      code,
      sendBacks: report.sendBacks,
      risks: report.risks,
      digest: digestOf(checkout?.commit ?? null, [...files, ...evidence])
    }
  }
}

/** The digest the same result has now; null when part of it is gone or not committed. */
export async function currentDeliveryDigest(
  runtime: LoomRuntimeService,
  delivery: Pick<DeliveryRecord, 'config' | 'workspace'>,
  result: PipelineDeliveryResult
): Promise<string | null> {
  try {
    const files = await Promise.all(
      [...result.files, ...result.evidence].map(async ({ path }) => ({
        path,
        sha256: await hashFile(path)
      }))
    )
    const checkout = await readDeliveryCheckout(runtime, delivery)
    if (checkout && checkout.uncommitted.length > 0) {
      return null
    }
    return digestOf(checkout?.commit ?? null, files)
  } catch {
    return null
  }
}

/** A listed file for the page to show, only while it is still the one that was checked. */
export async function readDeliveryFile(
  file: PipelineDeliveryFile
): Promise<PipelineDeliveryFileContent> {
  const type = IMAGE_TYPES[extname(file.path).toLowerCase()]
  if (file.size > (type ? IMAGE_MAX : TEXT_MAX)) {
    return { kind: 'other' }
  }
  const handle = await open(file.path, 'r').catch(() => null)
  if (!handle) {
    return { kind: 'other' }
  }
  try {
    const bytes = await handle.readFile()
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
      return { kind: 'other' }
    }
    if (type) {
      return { kind: 'image', dataUrl: `data:${type};base64,${bytes.toString('base64')}` }
    }
    return bytes.includes(0) ? { kind: 'other' } : { kind: 'text', text: bytes.toString('utf8') }
  } finally {
    await handle.close()
  }
}
