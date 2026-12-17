import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  getRepoDialableSshTargetId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { inspectLocalSetupScriptImports } from '../../workspace-hooks/setup-script-import-inspection'
import { blockedWslDistroForPath } from '../../wsl/filesystem/wsl-unc-access-gate'
import { resolveRepoForExecutionHost } from '../worktrees/repo-host-ownership'
import type { WorktreeIpcContext } from '../worktrees/worktree-ipc-context'

export function registerWorktreeHookInspectionHandler(
  context: Pick<WorktreeIpcContext, 'store'>,
  ipc: IpcHandleRegistrar
): void {
  const { store } = context

  ipc.handle(
    'hooks:inspectSetupScriptImports',
    async (_event, args: { repoId: string; hostId?: ExecutionHostId }) => {
      const repo = resolveRepoForExecutionHost(store, args.repoId, args.hostId)
      // SSH ownership must never fall through to local filesystem inspection.
      if (!repo || isFolderRepo(repo) || getRepoDialableSshTargetId(repo)) {
        return []
      }
      // A background sidebar inspection: opening `\\wsl.localhost` paths would boot a stopped distro (E9).
      if (await blockedWslDistroForPath(repo.path)) {
        return []
      }

      return inspectLocalSetupScriptImports(repo.path)
    }
  )
}
