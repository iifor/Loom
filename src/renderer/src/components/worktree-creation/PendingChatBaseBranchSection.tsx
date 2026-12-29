import React from 'react'
import { Check, Star } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { FilePathCursorTooltip } from '@/components/file-actions/file-path-cursor-tooltip'
import { useCreateFromDefault } from '@/components/repo/use-create-from-default'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { searchRuntimeRepoBaseRefs } from '@/runtime/source-control/references/runtime-repo-client'
import { isRuntimeRepoRefSearchQueryWithinLimit } from '@/runtime/source-control/references/runtime-repo-search-bounds'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { branchRefLabel, branchRefLabels } from '../../../../shared/git/refs/branch-ref-label'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'

function buildBranchOptions(
  currentBranchRef: string | undefined,
  effectiveDefault: string | null,
  searchResults: readonly string[],
  worktrees: readonly Worktree[]
) {
  const options = new Set<string>()
  if (currentBranchRef) {
    options.add(currentBranchRef)
  }
  if (effectiveDefault) {
    options.add(effectiveDefault)
  }
  for (const worktree of worktrees) {
    const branch = worktree.branch.trim().replace(/^refs\/heads\//, '')
    if (branch) {
      options.add(searchResults.includes(branch) ? branch : `refs/heads/${branch}`)
    }
  }
  for (const branch of searchResults) {
    options.add(branch)
  }
  const merged = Array.from(options)
  const labels = branchRefLabels(merged)
  merged.sort((left, right) => (labels.get(left) ?? left).localeCompare(labels.get(right) ?? right))
  return { options: merged, labels }
}

export function PendingChatBaseBranchSection({
  repo,
  worktrees,
  value,
  currentBranchRef,
  currentBranchLabel,
  onSelect,
  onSetDefault,
  autoFocusSearch
}: {
  repo: Repo
  worktrees: readonly Worktree[]
  value: string | undefined
  currentBranchRef: string | undefined
  currentBranchLabel: string | undefined
  onSelect: (baseBranch: string | undefined) => void
  onSetDefault?: (baseBranch: string) => void | Promise<void>
  autoFocusSearch: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const repoHostId = getRepoExecutionHostId(repo)
  const [query, setQuery] = React.useState('')
  const [searchResults, setSearchResults] = React.useState<string[]>([])
  const [isSearching, setIsSearching] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const effectiveDefault = useCreateFromDefault(repo, searchResults, true)

  React.useEffect(() => {
    if (!autoFocusSearch) {
      return
    }
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [autoFocusSearch])

  React.useEffect(() => {
    if (!isRuntimeRepoRefSearchQueryWithinLimit(query)) {
      setSearchResults([])
      setIsSearching(false)
      return
    }
    let stale = false
    setIsSearching(true)
    const timer = window.setTimeout(() => {
      void searchRuntimeRepoBaseRefs(repoHostId, repo.id, query.trim(), 30)
        .then((results) => {
          if (!stale) {
            setSearchResults(results)
          }
        })
        .catch(() => {
          if (!stale) {
            setSearchResults([])
          }
        })
        .finally(() => {
          if (!stale) {
            setIsSearching(false)
          }
        })
    }, 200)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [query, repo.id, repoHostId])

  const { options: branchOptions, labels } = React.useMemo(
    () => buildBranchOptions(currentBranchRef, effectiveDefault, searchResults, worktrees),
    [currentBranchRef, effectiveDefault, searchResults, worktrees]
  )

  const currentSelected =
    Boolean(currentBranchRef && currentBranchLabel) &&
    (!value || value === currentBranchRef || branchRefLabel(value) === currentBranchLabel)
  const showDefaultRow =
    Boolean(effectiveDefault) &&
    (!currentBranchLabel || branchRefLabel(effectiveDefault!) !== currentBranchLabel)
  const defaultSelected =
    showDefaultRow && (value === effectiveDefault || (!currentBranchRef && !value))

  function renderBranchContextMenu(branch: string, row: React.ReactNode): React.ReactNode {
    if (!onSetDefault || !branch) {
      return row
    }
    const isDefault = effectiveDefault === branch
    return (
      <ContextMenu key={branch}>
        <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
        <ContextMenuContent className="z-[70]">
          <ContextMenuItem
            disabled={isDefault}
            onSelect={() => {
              void onSetDefault(branch)
            }}
          >
            <Star className="size-3.5" />
            {isDefault
              ? t('auto.components.agent.AgentCombobox.1b0d6965fa', 'Current default')
              : t('auto.components.agent.AgentCombobox.9c6b59fe58', 'Set as default')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  return (
    <div>
      <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
        {t('auto.components.worktree.creation.PendingNativeChatCreation.baseBranch', 'Base branch')}
      </div>
      <Command>
        <CommandInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder={t(
            'auto.components.automations.CreateFromPicker.f061f49e3f',
            'Search repo branches...'
          )}
        />
        <CommandList className="max-h-52">
          <CommandEmpty>
            {isSearching
              ? t(
                  'auto.components.automations.CreateFromPicker.9ce96621f4',
                  'Searching branches...'
                )
              : t('auto.components.automations.CreateFromPicker.79512f22a7', 'No branches found.')}
          </CommandEmpty>
          {currentBranchRef && currentBranchLabel
            ? renderBranchContextMenu(
                currentBranchRef,
                <CommandItem
                  value={`${currentBranchLabel} ${currentBranchRef} current`}
                  onSelect={() => onSelect(undefined)}
                >
                  <Check
                    className={cn(
                      'size-3.5 shrink-0',
                      currentSelected ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <FilePathCursorTooltip path={currentBranchLabel}>
                    <span className="min-w-0 truncate font-mono text-xs">
                      {t(
                        'auto.components.worktree.creation.PendingNativeChatCreation.currentBranchOption',
                        '{{branch}} (current)',
                        { branch: currentBranchLabel }
                      )}
                    </span>
                  </FilePathCursorTooltip>
                </CommandItem>
              )
            : null}
          {showDefaultRow && effectiveDefault
            ? renderBranchContextMenu(
                effectiveDefault,
                <CommandItem
                  value={`${effectiveDefault} default`}
                  onSelect={() => onSelect(effectiveDefault)}
                >
                  <Check
                    className={cn(
                      'size-3.5 shrink-0',
                      defaultSelected ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <FilePathCursorTooltip path={effectiveDefault}>
                    <span className="min-w-0 truncate font-mono text-xs">
                      {t(
                        'auto.components.automations.CreateFromPicker.e53d306056',
                        '{{value0}} (default)',
                        { value0: branchRefLabel(effectiveDefault) }
                      )}
                    </span>
                  </FilePathCursorTooltip>
                </CommandItem>
              )
            : null}
          {branchOptions
            .filter(
              (branch) =>
                branch !== currentBranchRef &&
                (!currentBranchLabel || branchRefLabel(branch) !== currentBranchLabel) &&
                branch !== effectiveDefault
            )
            .map((branch) =>
              renderBranchContextMenu(
                branch,
                <CommandItem key={branch} value={branch} onSelect={() => onSelect(branch)}>
                  <Check
                    className={cn(
                      'size-3.5 shrink-0',
                      value === branch ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <FilePathCursorTooltip path={branch}>
                    <span className="min-w-0 truncate font-mono text-xs">{labels.get(branch)}</span>
                  </FilePathCursorTooltip>
                </CommandItem>
              )
            )}
        </CommandList>
      </Command>
    </div>
  )
}
