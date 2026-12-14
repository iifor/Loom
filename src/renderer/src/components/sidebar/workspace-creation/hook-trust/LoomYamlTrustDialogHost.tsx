import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store/index'

const LoomYamlTrustDialog = lazy(() => import('./LoomYamlTrustDialog'))

/** Mounted at the app root so trust prompts work from Settings and toasts when the sidebar is unmounted. */
export function LoomYamlTrustDialogHost(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'confirm-loom-yaml-hooks')
  return open ? (
    <ModalBoundary boundaryId="modal.loom-yaml-trust" resetKey>
      <LoomYamlTrustDialog />
    </ModalBoundary>
  ) : null
}
