import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { reviewLoomYamlApproval } from '@/runtime/repo-hooks/ensure-hooks-confirmed'
import {
  isDesktopHookRepoTrusted,
  showLoomYamlReviewInspectionError
} from '@/runtime/repo-hooks/hook-script-confirmation'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { SearchableSetting } from '../../section-layout/SearchableSetting'

type LoomYamlApprovalRowProps = {
  repoId: string
  hostId: ExecutionHostId
  hasSharedSetup: boolean
  forceVisible?: boolean
}

export async function requestSettingsLoomYamlApproval(
  repoId: string,
  scriptKind: 'setup' | 'archive',
  hostId: ExecutionHostId,
  signal: AbortSignal,
  onSettled: () => void,
  getState: () => ReturnType<typeof useAppStore.getState> = useAppStore.getState
): Promise<void> {
  try {
    const result = await reviewLoomYamlApproval(
      getState,
      repoId,
      scriptKind,
      hostId,
      'settings',
      undefined,
      signal
    )
    if (
      !signal.aborted &&
      result.decision === 'skip' &&
      result.skipReason === 'inspection-failed'
    ) {
      showLoomYamlReviewInspectionError()
    }
  } catch (error) {
    if (!signal.aborted) {
      console.error('Failed to review loom.yaml approval:', error)
      showLoomYamlReviewInspectionError()
    }
  } finally {
    if (!signal.aborted) {
      onSettled()
    }
  }
}

export function LoomYamlApprovalRow({
  repoId,
  hostId,
  hasSharedSetup,
  forceVisible = false
}: LoomYamlApprovalRowProps): React.JSX.Element {
  const t = useTranslate()
  const [pending, setPending] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      abortRef.current?.abort()
      abortRef.current = null
    },
    []
  )
  const repos = useAppStore((state) => state.repos)
  const projectGroups = useAppStore((state) => state.projectGroups)
  const repoTrust = useAppStore((state) => state.trustedLoomHooks[repoId])
  // Why 'archive': folders require repo-wide trust for archive scripts, matching delete checks.
  const isApproved = useMemo(
    () =>
      isDesktopHookRepoTrusted(
        { repos, projectGroups, trustedLoomHooks: repoTrust ? { [repoId]: repoTrust } : {} },
        repoId,
        'workspace',
        'archive',
        hostId
      ),
    [repos, projectGroups, repoTrust, repoId, hostId]
  )
  const clearLoomHookTrustForRepo = useAppStore((state) => state.clearLoomHookTrustForRepo)

  const title = t(
    'components.settings.RepositoryHooksSection.loomYamlApprovalTitle',
    'loom.yaml scripts'
  )
  const description = t(
    'components.settings.RepositoryHooksSection.loomYamlApprovalDescription',
    'Approve shared repository scripts to run without prompting.'
  )

  const handleApprove = (): void => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    void requestSettingsLoomYamlApproval(
      repoId,
      hasSharedSetup ? 'setup' : 'archive',
      hostId,
      controller.signal,
      () => {
        if (abortRef.current === controller) {
          abortRef.current = null
          setPending(false)
        }
      }
    )
  }

  return (
    <SearchableSetting
      title={title}
      description={description}
      className="py-4"
      forceVisible={forceVisible}
      keywords={['loom.yaml', 'approve', 'approval', 'trust', 'revoke', 'scripts', 'hooks']}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-sm font-semibold">{title}</h5>
            {isApproved ? (
              <Badge variant="success">
                {t('components.settings.RepositoryHooksSection.loomYamlApproved', 'Approved')}
              </Badge>
            ) : (
              <Badge variant="warning">
                {t(
                  'components.settings.RepositoryHooksSection.loomYamlNeedsApproval',
                  'Needs approval'
                )}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {isApproved ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => clearLoomHookTrustForRepo(repoId)}
            aria-label={t(
              'components.settings.RepositoryHooksSection.revokeLoomYamlApprovalAria',
              'Revoke approval of loom.yaml scripts'
            )}
          >
            {t('components.settings.RepositoryHooksSection.revokeLoomYamlApproval', 'Revoke')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={pending}
            onClick={handleApprove}
            aria-label={t(
              'components.settings.RepositoryHooksSection.approveLoomYamlAria',
              'Approve loom.yaml scripts'
            )}
          >
            {t('components.settings.RepositoryHooksSection.approveLoomYaml', 'Approve')}
          </Button>
        )}
      </div>
    </SearchableSetting>
  )
}
