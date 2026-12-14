import type { Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { readNodeFileWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { resolveHookCommandSourcePolicy } from '../../shared/workspace-setup/hooks/hook-command-source-policy'
import type { WorkspaceHookOwner } from '../../shared/workspace-setup/hooks/workspace-hook-owner'
import { parseLoomYaml } from '../../shared/workspace-setup/loom-yaml'
import { MAX_LOOM_YAML_BYTES } from '../../shared/workspace-setup/loom-yaml-file-limit'
import type { LoomHooks } from '../../shared/workspace-setup/loom-yaml-hook-types'
import { getEffectiveHooksFromConfig } from './effective-hook-config'
import { loomYamlPath } from './hooks'

const MAX_CACHED_LOOM_YAML_ENTRIES = 128

const cachedLoomYamlHooks = new Map<string, { fingerprint: string; hooks: LoomHooks | null }>()
const inFlightLoomYamlLoads = new Map<string, Promise<LoomHooks | null>>()

const statFingerprint = (s: Stats): string => `${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`

function rememberLoomYamlHooks(path: string, fingerprint: string, hooks: LoomHooks | null): void {
  cachedLoomYamlHooks.delete(path)
  cachedLoomYamlHooks.set(path, { fingerprint, hooks })
  if (cachedLoomYamlHooks.size > MAX_CACHED_LOOM_YAML_ENTRIES) {
    const oldest = cachedLoomYamlHooks.keys().next().value
    if (oldest !== undefined) {
      cachedLoomYamlHooks.delete(oldest)
    }
  }
}

export async function loadHooksAsync(repoPath: string): Promise<LoomHooks | null> {
  const yamlPath = loomYamlPath(repoPath)
  let fileStats: Stats
  try {
    fileStats = await stat(yamlPath)
  } catch {
    cachedLoomYamlHooks.delete(yamlPath)
    return null
  }
  if (!fileStats.isFile() || fileStats.size > MAX_LOOM_YAML_BYTES) {
    cachedLoomYamlHooks.delete(yamlPath)
    return null
  }
  const fingerprint = statFingerprint(fileStats)
  const cached = cachedLoomYamlHooks.get(yamlPath)
  if (cached?.fingerprint === fingerprint) {
    rememberLoomYamlHooks(yamlPath, cached.fingerprint, cached.hooks)
    return cached.hooks
  }
  // Key pending loads by path + stat fingerprint so edits during an in-flight read never serve stale hooks.
  const loadKey = `${yamlPath}\0${fingerprint}`
  const pending = inFlightLoomYamlLoads.get(loadKey)
  if (pending) {
    return pending
  }
  const load = readNodeFileWithinLimit(yamlPath, MAX_LOOM_YAML_BYTES, { regularFileOnly: true })
    .then(({ buffer, stats: readStats }) => {
      const hooks = parseLoomYaml(buffer.toString('utf-8'))
      rememberLoomYamlHooks(yamlPath, statFingerprint(readStats), hooks)
      return hooks
    })
    .catch(() => {
      cachedLoomYamlHooks.delete(yamlPath)
      return null
    })
    .finally(() => {
      if (inFlightLoomYamlLoads.get(loadKey) === load) {
        inFlightLoomYamlLoads.delete(loadKey)
      }
    })
  inFlightLoomYamlLoads.set(loadKey, load)
  return load
}

export async function hasEffectiveArchiveScriptAsync(
  repo: WorkspaceHookOwner,
  worktreePath?: string,
  options: { canReadFilesystem?: () => Promise<boolean> } = {}
): Promise<boolean> {
  const localArchive = repo.hookSettings?.scripts.archive?.trim()
  const policy = resolveHookCommandSourcePolicy(repo.hookSettings?.commandSourcePolicy, {
    hasLocalScript: Boolean(localArchive)
  })
  if (policy === 'local-only') {
    return Boolean(localArchive)
  }
  if (policy === 'run-both' && localArchive) {
    return true
  }
  if (options.canReadFilesystem && !(await options.canReadFilesystem())) {
    return false
  }
  const yamlHooks = await loadHooksAsync(worktreePath ?? repo.path)
  return Boolean(getEffectiveHooksFromConfig(repo, yamlHooks)?.scripts.archive)
}
