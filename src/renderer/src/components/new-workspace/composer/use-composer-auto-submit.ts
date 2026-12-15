import { useEffect, useEffectEvent, useRef } from 'react'
import { useAppStore } from '@/store/index'
import type { ComposerModalData } from './composer-modal-data'

// Agent detection and the loom.yaml check normally settle well within this.
const AUTO_SUBMIT_READY_TIMEOUT_MS = 4000

const preventDefault = (event: Event): void => event.preventDefault()

/** Spread last on the hidden pass's non-modal DialogContent: no pointer, focus or Escape capture. */
export const hiddenComposerDialogProps = {
  'aria-hidden': true,
  className: 'invisible',
  onInteractOutside: preventDefault,
  onEscapeKeyDown: preventDefault,
  onOpenAutoFocus: preventDefault
} as const

/** Creates from the composer's defaults while it stays hidden; anything needing the user reopens the normal dialog. */
export function useComposerAutoSubmit(
  modalData: ComposerModalData,
  submit: () => Promise<void>,
  createDisabled: boolean,
  composer: { shouldWaitForSetupCheck: boolean; selectedRepoRequiresConnection: boolean },
  agentDetection: { state: string }
): void {
  const enabled = modalData.autoSubmit === true
  // Agent detection must settle so the default agent matches what the dialog would preselect.
  const ready =
    !createDisabled && !composer.shouldWaitForSetupCheck && agentDetection.state === 'settled'
  const blocked = composer.selectedRepoRequiresConnection
  const attemptedRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const reopenAsDialog = useEffectEvent(() => {
    const store = useAppStore.getState()
    // Only replace the modal this composer still owns; success closes it and handoff may reopen its own.
    if (
      !mountedRef.current ||
      store.activeModal !== 'new-workspace-composer' ||
      store.modalData !== modalData
    ) {
      return
    }
    store.openModal('new-workspace-composer', { ...modalData, autoSubmit: false })
  })

  const runSubmit = useEffectEvent(async () => {
    await submit()
    reopenAsDialog()
  })

  useEffect(() => {
    if (!enabled || attemptedRef.current || !(ready || blocked)) {
      return
    }
    attemptedRef.current = true
    if (blocked) {
      reopenAsDialog()
      return
    }
    void runSubmit()
  }, [enabled, ready, blocked])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const timer = window.setTimeout(() => {
      if (!attemptedRef.current) {
        attemptedRef.current = true
        reopenAsDialog()
      }
    }, AUTO_SUBMIT_READY_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [enabled])
}
