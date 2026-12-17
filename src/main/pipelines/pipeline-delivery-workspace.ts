// Where one requirement is carried out: a new workspace of the chosen project, or a folder of its own.
// Evidence always goes to that folder, so a project never gains files it did not ask for.
import { access, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import type {
  PipelineDeliveryCode,
  PipelineDeliveryConfig,
  PipelineDeliveryWorkspace
} from '../../shared/pipelines/pipeline-delivery'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import type { Repo } from '../../shared/repository/repo-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import { botsRootFolder } from '../bots/bot-home'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { hostQualifiedRepoSelector } from '../runtime/workspaces/catalog/runtime-repo-selector'
import {
  readUnattendedSetupTrustContext,
  resolveUnattendedSetupLaunch
} from '../workspace-hooks/effective-hook-config'
import { getLocalProjectGhExecOptions } from '../workspaces/execution-host/project-runtime-git-options'
import type { DeliveryRecord } from './pipeline-rows'

const CHANGED_FILES_MAX = 500

export type DeliveryPlace = { folder: string; workspace: PipelineDeliveryWorkspace }

export function pipelineDeliveriesRoot(): string {
  return join(dirname(botsRootFolder()), 'deliveries')
}

export function requireDeliveryProject(runtime: LoomRuntimeService, projectId: string): Repo {
  const repo = runtime
    .requireStore()
    .getRepos()
    .find((entry) => entry.id === projectId)
  if (!repo) {
    throw new BotFailureError('pipelineProjectGone')
  }
  return repo
}

async function git(
  runtime: LoomRuntimeService,
  projectId: string,
  cwd: string,
  args: string[]
): Promise<string> {
  const repo = requireDeliveryProject(runtime, projectId)
  const { wslDistro } = getLocalProjectGhExecOptions(runtime.requireStore(), repo)
  const { stdout } = await gitExecFileAsync(args, { cwd, ...(wslDistro ? { wslDistro } : {}) })
  return stdout
}

async function deliveriesGroupId(runtime: LoomRuntimeService, root: string): Promise<string> {
  const existing = runtime.listProjectGroups().find((group) => group.parentPath === root)
  return (
    existing ??
    (await runtime.createProjectGroup({
      name: 'Pipelines',
      parentPath: root,
      createdFrom: 'manual'
    }))
  ).id
}

/** False once the owner removed the workspace or its folder. */
export async function deliveryPlaceExists(
  runtime: LoomRuntimeService,
  { key, path }: PipelineDeliveryWorkspace
): Promise<boolean> {
  const scope = parseWorkspaceKey(key)
  const onDisk = await access(path).then(
    () => true,
    () => false
  )
  return (
    onDisk &&
    (scope?.type !== 'folder' ||
      runtime.listFolderWorkspaces().some(({ id }) => id === scope.folderWorkspaceId))
  )
}

export async function openDeliveryPlace(
  runtime: LoomRuntimeService,
  delivery: Pick<DeliveryRecord, 'id' | 'briefNumber' | 'title'>,
  place: PipelineDeliveryConfig['place'],
  /** The commit that is live in this project, if Loom put one there. */
  live: string | null
): Promise<DeliveryPlace> {
  const root = pipelineDeliveriesRoot()
  const name = `need-${delivery.briefNumber}-${delivery.id.slice(0, 8)}`
  const folder = join(root, name)
  await mkdir(join(folder, 'evidence'), { recursive: true })
  if (place.kind === 'folder') {
    const made = runtime.listFolderWorkspaces().find((entry) => entry.folderPath === folder)
    const workspace =
      made ??
      (
        await runtime.createFolderWorkspace({
          projectGroupId: await deliveriesGroupId(runtime, root),
          name: delivery.title,
          folderPath: folder,
          agentLaunchMode: 'structured'
        })
      ).folderWorkspace
    return {
      folder,
      workspace: {
        key: folderWorkspaceKey(workspace.id),
        path: folder,
        branch: null,
        base: null
      }
    }
  }
  const repo = requireDeliveryProject(runtime, place.projectId)
  const setup = resolveUnattendedSetupLaunch(
    repo,
    undefined,
    readUnattendedSetupTrustContext(runtime)
  )
  const { worktree } = await runtime.createManagedWorktree({
    repoSelector: hostQualifiedRepoSelector(`id:${repo.id}`, getRepoExecutionHostId(repo)),
    name,
    displayName: delivery.title,
    displayNameKind: 'user',
    runHooks: false,
    setupDecision: setup.decision,
    ...(setup.approvedSetupHashes?.length
      ? { approvedSetupHashes: setup.approvedSetupHashes }
      : {}),
    activate: false
  })
  if (isFolderRepo(repo)) {
    return {
      folder,
      workspace: { key: worktree.id, path: worktree.path, branch: null, base: null }
    }
  }
  const run = (args: string[]) => git(runtime, repo.id, worktree.path, args)
  if (live) {
    // Released work may not be merged yet. When this can't fast-forward, the check before release says so.
    await run(['merge', '--ff-only', live]).catch(() => undefined)
  }
  return {
    folder,
    workspace: {
      key: worktree.id,
      path: worktree.path,
      branch: (await run(['rev-parse', '--abbrev-ref', 'HEAD'])).trim(),
      base: (await run(['rev-parse', 'HEAD'])).trim()
    }
  }
}

export type DeliveryCheckout = { commit: string; uncommitted: string[] }

/** Null when the work is not in Git. */
export async function readDeliveryCheckout(
  runtime: LoomRuntimeService,
  { config, workspace }: Pick<DeliveryRecord, 'config' | 'workspace'>
): Promise<DeliveryCheckout | null> {
  if (config?.place.kind !== 'project' || !workspace?.base) {
    return null
  }
  const { projectId } = config.place
  const run = (args: string[]) => git(runtime, projectId, workspace.path, args)
  const status = await run(['status', '--porcelain', '--untracked-files=normal'])
  return {
    commit: (await run(['rev-parse', 'HEAD'])).trim(),
    uncommitted: status.split('\n').filter(Boolean)
  }
}

export async function readDeliveryCode(
  runtime: LoomRuntimeService,
  { config, workspace }: Pick<DeliveryRecord, 'config' | 'workspace'>,
  commit: string
): Promise<PipelineDeliveryCode | null> {
  if (config?.place.kind !== 'project' || !workspace?.base || commit === workspace.base) {
    return null
  }
  const { projectId } = config.place
  const changed = await git(runtime, projectId, workspace.path, [
    'diff',
    '--numstat',
    '-z',
    '--no-renames',
    workspace.base,
    commit
  ])
  const count = (value: string): number | null => (value === '-' ? null : Number(value))
  const branch = await git(runtime, projectId, workspace.path, [
    'rev-parse',
    '--abbrev-ref',
    'HEAD'
  ])
  return {
    base: workspace.base,
    commit,
    branch: branch.trim() === 'HEAD' ? null : branch.trim(),
    files: changed
      .split('\0')
      .filter(Boolean)
      .slice(0, CHANGED_FILES_MAX)
      .map((line) => {
        const [added, deleted, ...path] = line.split('\t')
        return { path: path.join('\t'), added: count(added), deleted: count(deleted) }
      })
  }
}

/** Whether `commit` builds on what is live; null when this repository no longer knows that commit. */
export async function buildsOnLive(
  runtime: LoomRuntimeService,
  { projectId, workspace }: { projectId: string; workspace: PipelineDeliveryWorkspace },
  live: string,
  commit: string
): Promise<boolean | null> {
  const run = (args: string[]) => git(runtime, projectId, workspace.path, args)
  try {
    await run(['cat-file', '-e', `${live}^{commit}`])
  } catch {
    return null
  }
  const behind = await run(['rev-list', '--count', live, `^${commit}`])
  return behind.trim() === '0'
}

export function readChangeSince(
  runtime: LoomRuntimeService,
  { projectId, workspace }: { projectId: string; workspace: PipelineDeliveryWorkspace },
  from: string,
  commit: string
): Promise<string> {
  return git(runtime, projectId, workspace.path, [
    '-c',
    'core.quotePath=false',
    'diff',
    '--unified=0',
    '--no-color',
    '--no-ext-diff',
    '--no-renames',
    from,
    commit
  ])
}
