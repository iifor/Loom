// Resumed stale holders must prove their generation on-host before every step, preventing writes or release under a successor's fence.
import { AsyncLocalStorage } from 'node:async_hooks'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'

export const LOOMD_FENCE_OWNER_FILENAME = '.loom-fence-owner'
export const LOOMD_FENCE_LOST_MARKER = '__LOOMD_FENCE_LOST__'
/** EX_TEMPFAIL: this superseded generation cannot retry its step. */
export const LOOMD_FENCE_LOST_EXIT = 75

export type LoomdFence = { lockDir: string; token: string }

const scope = new AsyncLocalStorage<LoomdFence>()

export function runWithLoomdFence<T>(fence: LoomdFence, run: () => Promise<T>): Promise<T> {
  return scope.run(fence, run)
}

export function currentLoomdFence(): LoomdFence | null {
  return scope.getStore() ?? null
}

export class LoomdFenceLostError extends Error {
  constructor() {
    super(
      "This run's activation fence was taken over by another run, so it stopped before changing the host."
    )
    this.name = 'LoomdFenceLostError'
  }
}

export function posixLoomdFenceOwnedTest(fence: LoomdFence): string {
  const owner = quotePosixShell(
    `${fence.lockDir.replace(/\/+$/u, '')}/${LOOMD_FENCE_OWNER_FILENAME}`
  )
  return `[ "$(cat ${owner} 2>/dev/null)" = ${quotePosixShell(fence.token)} ]`
}

export function posixLoomdFenceGuard(fence: LoomdFence): string {
  return `${posixLoomdFenceOwnedTest(fence)} || { echo ${LOOMD_FENCE_LOST_MARKER}; exit ${LOOMD_FENCE_LOST_EXIT}; };`
}

/** Use exit status and stdout; error messages quote commands containing the marker even when no guard failed. */
export function isLoomdFenceLost(error: unknown): boolean {
  if (!isSshCommandExitError(error)) {
    return false
  }
  // `powershell -Command` reports any nonzero native exit as 1.
  const exited = error.exitCode === LOOMD_FENCE_LOST_EXIT || error.exitCode === 1
  return exited && error.stdout.trim().split(/\r?\n/u).at(-1) === LOOMD_FENCE_LOST_MARKER
}
