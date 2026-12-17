// Capabilities on this host: one folder each under `capabilities/`, next to the bots' homes. A
// folder is listed by its capability.json and trusted by a digest of everything in it.
import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import {
  PIPELINE_CAPABILITY_FILE,
  PIPELINE_CAPABILITY_ID,
  PipelineCapabilityManifest,
  type PipelineCapability
} from '../../shared/pipelines/pipeline-capability'
import { errorMessage } from '../../shared/errors/error-message'
import { botsRootFolder } from '../bots/bot-home'

const MAX_FILES = 2_000
const MAX_BYTES = 50 * 1024 * 1024

export function pipelineCapabilitiesRoot(): string {
  return join(dirname(botsRootFolder()), 'capabilities')
}

async function listFiles(folder: string): Promise<{ path: string; size: number }[]> {
  const files: { path: string; size: number }[] = []
  const pending = [folder]
  let bytes = 0
  for (let current = pending.pop(); current; current = pending.pop()) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        pending.push(path)
        continue
      }
      // A link's target can change without this folder changing, so it can't be trusted by digest.
      if (!entry.isFile()) {
        throw new Error(`${entry.name}: links and special files are not allowed.`)
      }
      const { size } = await lstat(path)
      bytes += size
      files.push({ path, size })
      if (files.length > MAX_FILES || bytes > MAX_BYTES) {
        throw new Error('The folder is over 2,000 files or 50 MB.')
      }
    }
  }
  return files
}

/** Names, lengths and bytes of every file, so no two folders share a digest by concatenation. */
export async function hashCapabilityFolder(folder: string): Promise<string> {
  const hash = createHash('sha256')
  const files = (await listFiles(folder))
    .map(({ path }) => ({ path, name: relative(folder, path).split(sep).join('/') }))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
  for (const { path, name } of files) {
    const bytes = await readFile(path)
    hash.update(`${Buffer.byteLength(name)}:${name}:${bytes.length}:`).update(bytes)
  }
  return hash.digest('hex')
}

export async function readPipelineCapability(
  root: string,
  id: string,
  trusts: (id: string, hash: string) => boolean
): Promise<PipelineCapability> {
  const folder = join(root, id)
  const unusable = (error: string): PipelineCapability => ({
    folder,
    manifest: null,
    error,
    hash: null,
    trusted: false,
    savedCredentials: []
  })
  try {
    const raw: unknown = JSON.parse(await readFile(join(folder, PIPELINE_CAPABILITY_FILE), 'utf8'))
    const manifest = PipelineCapabilityManifest.safeParse(raw)
    if (!manifest.success) {
      const issue = manifest.error.issues[0]
      return unusable(`${PIPELINE_CAPABILITY_FILE}: ${issue.path.join('.')} ${issue.message}`)
    }
    if (manifest.data.id !== id) {
      return unusable(`${PIPELINE_CAPABILITY_FILE}: id must be the folder's name, "${id}".`)
    }
    const hash = await hashCapabilityFolder(folder)
    return {
      folder,
      manifest: manifest.data,
      error: null,
      hash,
      trusted: trusts(id, hash),
      savedCredentials: []
    }
  } catch (error) {
    return unusable(errorMessage(error))
  }
}

export async function listPipelineCapabilities(
  root: string,
  trusts: (id: string, hash: string) => boolean
): Promise<PipelineCapability[]> {
  await mkdir(root, { recursive: true })
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && PIPELINE_CAPABILITY_ID.test(entry.name))
    .map((entry) => entry.name)
    .toSorted()
  return Promise.all(names.map((name) => readPipelineCapability(root, name, trusts)))
}
