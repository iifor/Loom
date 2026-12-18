import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { Button } from '../../../ui/button'
import { Label } from '../../../ui/label'
import { Switch } from '../../../ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { BaseRefPicker } from '../../../source-control/BaseRefPicker'
import { RepoSettingsDraftInput } from '../RepositorySettingsDraftInput'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { BranchPrefixFeedback } from '../../source-control/BranchPrefixFeedback'
import { useTranslate } from '@/i18n/use-translate'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { sanitizeRepoBranchPrefixStrategy } from '../../../../../../shared/git/branches/branch-prefix'
import {
  effectiveExternalWorktreeVisibility,
  isLegacyRepoForExternalWorktreeVisibility
} from '../../../../../../shared/worktree/visibility/external-worktree-visibility'

type RepositoryWorktreeDefaultsUpdate = Pick<
  Repo,
  | 'worktreeBasePath'
  | 'worktreeBaseRef'
  | 'worktreeBranchPrefix'
  | 'worktreeBranchPrefixCustom'
  | 'autoCreateWorkspace'
> & {
  externalWorktreeVisibility?: Repo['externalWorktreeVisibility'] | null
}

type RepositoryWorktreeDefaultsSectionProps = {
  repo: Repo
  settings: Pick<GlobalSettings, 'workspaceDir' | 'worktreeVisibilityDefaults'> | null
  updateRepo: (
    repoId: string,
    updates: Partial<RepositoryWorktreeDefaultsUpdate>
  ) => void | Promise<boolean>
  refreshRepo: (repoId: string) => void | Promise<unknown>
  forceVisible: boolean
}

export function RepositoryWorktreeDefaultsSection({
  repo,
  settings,
  updateRepo,
  refreshRepo,
  forceVisible
}: RepositoryWorktreeDefaultsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const isLegacyRepo = isLegacyRepoForExternalWorktreeVisibility(repo)
  const globalVisibility =
    settings?.worktreeVisibilityDefaults?.external ?? (isLegacyRepo ? 'show' : 'hide')
  const effectiveVisibility = effectiveExternalWorktreeVisibility(
    repo,
    isLegacyRepo,
    settings?.worktreeVisibilityDefaults
  )
  const updateVisibility = async (value: string): Promise<void> => {
    const visibility = value === 'global' ? null : value === 'show' ? 'show' : 'hide'
    let updated = await updateRepo(repo.id, { externalWorktreeVisibility: visibility })
    if (updated === false && visibility === null) {
      updated = await updateRepo(repo.id, { externalWorktreeVisibility: effectiveVisibility })
    }
    if (updated !== false) {
      await refreshRepo(repo.id)
    }
  }
  const branchPrefix = repo.worktreeBranchPrefix ?? 'global'
  const autoCreateTitle = t(
    'components.settings.repository.autoCreateWorkspace',
    'Create workspaces automatically'
  )
  const autoCreateDescription = t(
    'components.settings.repository.autoCreateWorkspaceDescription',
    'Starting a new workspace in this project creates it right away from the defaults below, without the create dialog. The dialog still opens when a choice is needed.'
  )
  const branchPrefixTitle = t('components.settings.repository.branchPrefix', 'Branch prefix')
  return (
    <>
      <SearchableSetting
        title={autoCreateTitle}
        description={autoCreateDescription}
        keywords={[repo.displayName, 'auto create', 'automatic', 'new workspace', 'skip dialog']}
        className="py-3"
        forceVisible={forceVisible}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <Label>{autoCreateTitle}</Label>
            <p className="text-xs text-muted-foreground">{autoCreateDescription}</p>
          </div>
          <Switch
            checked={repo.autoCreateWorkspace === true}
            onCheckedChange={(checked) =>
              void updateRepo(repo.id, { autoCreateWorkspace: checked })
            }
            aria-label={autoCreateTitle}
          />
        </div>
      </SearchableSetting>

      <SearchableSetting
        title={branchPrefixTitle}
        description={t(
          'components.settings.repository.branchPrefixDescription',
          'Prefix added to branch names when creating worktrees in this project.'
        )}
        keywords={[repo.displayName, 'branch naming', 'naming convention', 'prefix', 'custom']}
        className="space-y-2 py-3"
        forceVisible={forceVisible}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Label>{branchPrefixTitle}</Label>
            <p className="text-xs text-muted-foreground">
              {t(
                'components.settings.repository.branchPrefixDescription',
                'Prefix added to branch names when creating worktrees in this project.'
              )}
            </p>
          </div>
          <Select
            value={branchPrefix}
            onValueChange={(value) => {
              const worktreeBranchPrefix = sanitizeRepoBranchPrefixStrategy(value)
              if (worktreeBranchPrefix) {
                void updateRepo(repo.id, { worktreeBranchPrefix })
              }
            }}
          >
            <SelectTrigger size="sm" className="h-8 w-[132px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="global">
                {t('auto.components.settings.RepositoryPane.useGlobal', 'Use global')}
              </SelectItem>
              <SelectItem value="git-username">
                {t('auto.components.settings.GitPane.d12c81a103', 'Git username')}
              </SelectItem>
              <SelectItem value="custom">
                {t('auto.components.settings.GitPane.1f32ba27a6', 'Custom')}
              </SelectItem>
              <SelectItem value="none">
                {t('auto.components.settings.GitPane.3d172725cc', 'None')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {branchPrefix === 'custom' ? (
          <>
            <RepoSettingsDraftInput
              repoId={repo.id}
              storeValue={repo.worktreeBranchPrefixCustom ?? ''}
              placeholder={t('auto.components.settings.GitPane.b559bf9899', 'e.g. feature')}
              onTextChange={(text) =>
                void updateRepo(repo.id, { worktreeBranchPrefixCustom: text })
              }
              className="h-9 max-w-xs"
            />
            <BranchPrefixFeedback rawPrefix={repo.worktreeBranchPrefixCustom ?? ''} />
          </>
        ) : null}
      </SearchableSetting>

      <SearchableSetting
        title={t('auto.components.settings.RepositoryPane.externalWorktrees', 'External worktrees')}
        description={t(
          'auto.components.settings.RepositoryPane.externalWorktreesDescription',
          'Override whether worktrees created outside Loom appear for this project.'
        )}
        keywords={[repo.displayName, 'external', 'non-Loom', 'visibility', 'sidebar']}
        className="space-y-2 py-3"
        forceVisible={forceVisible}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Label className="text-sm font-semibold">
              {t('auto.components.settings.RepositoryPane.externalWorktrees', 'External worktrees')}
            </Label>
            <p className="text-xs text-muted-foreground">
              {repo.externalWorktreeVisibility === undefined
                ? t(
                    'auto.components.settings.RepositoryPane.externalWorktreesInherited',
                    'Using global: {{value0}}',
                    {
                      value0:
                        effectiveVisibility === 'show'
                          ? t('auto.components.settings.RepositoryPane.show', 'Show')
                          : t('auto.components.settings.RepositoryPane.hide', 'Hide')
                    }
                  )
                : t(
                    'auto.components.settings.RepositoryPane.externalWorktreesGlobal',
                    'Global default: {{value0}}',
                    {
                      value0:
                        globalVisibility === 'show'
                          ? t('auto.components.settings.RepositoryPane.show', 'Show')
                          : t('auto.components.settings.RepositoryPane.hide', 'Hide')
                    }
                  )}
            </p>
          </div>
          <Select
            value={repo.externalWorktreeVisibility ?? 'global'}
            onValueChange={(value) => void updateVisibility(value)}
          >
            <SelectTrigger size="sm" className="h-8 w-[132px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="global">
                {t('auto.components.settings.RepositoryPane.useGlobal', 'Use global')}
              </SelectItem>
              <SelectItem value="show">
                {t('auto.components.settings.RepositoryPane.show', 'Show')}
              </SelectItem>
              <SelectItem value="hide">
                {t('auto.components.settings.RepositoryPane.hide', 'Hide')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </SearchableSetting>

      <SearchableSetting
        title={t('auto.components.settings.RepositoryPane.38df44846b', 'Default worktree base')}
        description={t(
          'auto.components.settings.RepositoryPane.8984d06520',
          'Default base branch or ref when creating worktrees.'
        )}
        keywords={[repo.displayName, 'base ref', 'branch']}
        className="space-y-3 py-3"
        forceVisible={forceVisible}
      >
        <Label className="text-sm font-semibold">
          {t('auto.components.settings.RepositoryPane.38df44846b', 'Default worktree base')}
        </Label>
        <BaseRefPicker
          repoId={repo.id}
          hostId={getRepoExecutionHostId(repo)}
          currentBaseRef={repo.worktreeBaseRef}
          onSelect={(ref) => updateRepo(repo.id, { worktreeBaseRef: ref })}
          onUsePrimary={() => updateRepo(repo.id, { worktreeBaseRef: undefined })}
        />
      </SearchableSetting>

      <SearchableSetting
        title={t('auto.components.settings.RepositoryPane.5ff7788414', 'Worktree location')}
        description={t(
          'auto.components.settings.RepositoryPane.e63bb96a9b',
          'Project-specific directory for new worktrees.'
        )}
        keywords={[
          repo.displayName,
          'worktree path',
          'workspace path',
          'directory',
          'relative',
          '../worktrees'
        ]}
        className="space-y-2 py-3"
        forceVisible={forceVisible}
      >
        <div className="flex items-center justify-between gap-3">
          <Label className="text-sm font-semibold">
            {t('auto.components.settings.RepositoryPane.5ff7788414', 'Worktree location')}
          </Label>
          {repo.worktreeBasePath ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => updateRepo(repo.id, { worktreeBasePath: undefined })}
            >
              {t('auto.components.settings.RepositoryPane.077dc18a4a', 'Use global')}
            </Button>
          ) : null}
        </div>
        <RepoSettingsDraftInput
          repoId={repo.id}
          storeValue={repo.worktreeBasePath ?? ''}
          placeholder={settings?.workspaceDir ?? ''}
          onTextChange={() => {}}
          onBlur={(e) => {
            const worktreeBasePath = e.currentTarget.value.trim() || undefined
            // Skip unchanged paths because main still prepares the root and may touch the filesystem.
            if (worktreeBasePath === (repo.worktreeBasePath?.trim() || undefined)) {
              return
            }
            updateRepo(repo.id, { worktreeBasePath })
          }}
          className="h-9 text-sm"
        />
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.RepositoryPane.15a99d9b9f',
            'Relative paths resolve from this project root.'
          )}
        </p>
      </SearchableSetting>
    </>
  )
}
