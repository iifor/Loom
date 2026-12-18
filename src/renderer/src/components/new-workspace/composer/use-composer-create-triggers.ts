import { useEffect, useRef, type RefObject } from 'react'
import { shouldAllowComposerEnterSubmitTarget } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'

export function useComposerSubmitShortcut({
  enabled,
  composerRef,
  createDisabled,
  onCreate
}: {
  /** False while a nested dialog owns input; never submit the underlying composer through this capture handler. */
  enabled: boolean
  composerRef: RefObject<HTMLDivElement | null>
  createDisabled: boolean
  onCreate: () => Promise<void>
}): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      // Creation uses the screen submit chord, outside configurable app commands.
      if (
        !isScreenSubmitShortcut(event) ||
        !(event.target instanceof HTMLElement) ||
        !shouldAllowComposerEnterSubmitTarget(event.target, composerRef.current) ||
        createDisabled ||
        composerRef.current?.hasAttribute('data-sparse-preset-editing')
      ) {
        return
      }
      event.preventDefault()
      void onCreate()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [enabled, composerRef, createDisabled, onCreate])
}

/** One attempt, for the project the composer opened on; a blocked submit leaves the dialog to the user. */
export function useComposerAutoCreate({
  requested,
  repoId,
  createDisabled,
  onCreate
}: {
  requested: boolean
  repoId: string
  createDisabled: boolean
  onCreate: () => Promise<void>
}): void {
  const openedRepoIdRef = useRef<string | null>(null)
  const attemptedRef = useRef(false)
  useEffect(() => {
    if (!repoId || attemptedRef.current) {
      return
    }
    openedRepoIdRef.current ??= repoId
    if (openedRepoIdRef.current !== repoId) {
      attemptedRef.current = true
      return
    }
    if (!requested || createDisabled) {
      return
    }
    attemptedRef.current = true
    void onCreate()
  }, [requested, repoId, createDisabled, onCreate])
}
