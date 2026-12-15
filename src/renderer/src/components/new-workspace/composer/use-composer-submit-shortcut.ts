import { useEffect } from 'react'
import type React from 'react'
import { shouldAllowComposerEnterSubmitTarget } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'

/** Submits the composer on the screen submit chord, outside configurable app commands. */
export function useComposerSubmitShortcut(
  enabled: boolean,
  composerRef: React.RefObject<HTMLElement | null>,
  createDisabled: boolean,
  handleCreate: () => Promise<void>
): void {
  useEffect(() => {
    if (!enabled) {
      // Nested dialogs own input; never submit the underlying composer through this capture handler.
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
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
      void handleCreate()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [enabled, composerRef, createDisabled, handleCreate])
}
