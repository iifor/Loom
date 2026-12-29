import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/loom-profiles/constants'
import type { PendingWorktreeCreation } from '@/lib/workspace/creation/pending-worktree-creation'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import PendingNativeChatCreation from './PendingNativeChatCreation'

const CREATION_ID = 'fixture-creation'
const REPO_ID = 'fixture-repo'
const FIXTURE_REPO = {
  id: REPO_ID,
  path: '/Users/dev/Kittens-quarrel',
  displayName: 'Kittens-quarrel',
  badgeColor: '',
  addedAt: 0,
  worktreeBaseRef: 'origin/main'
}
const FIXTURE_MAIN_WORKTREE = {
  id: 'fixture-main-worktree',
  repoId: REPO_ID,
  path: '/Users/dev/Kittens-quarrel',
  head: 'abc1234',
  branch: 'refs/heads/main',
  isBare: false,
  isMainWorktree: true,
  displayName: 'Kittens-quarrel',
  comment: '',
  linkedIssue: null,
  linkedLinearIssue: null,
  linkedPR: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 0
}

function frame(
  agent: TuiAgent,
  patch: Partial<PendingWorktreeCreation> = {},
  options?: {
    withRepo?: boolean
    showComposerDetails?: boolean
    setup?: () => void
    interact?: (frame: HTMLElement) => Promise<void> | void
  }
) {
  const entry: PendingWorktreeCreation = {
    creationId: CREATION_ID,
    phase: 'creating',
    status: 'creating',
    startedAt: Date.now() - 4_000,
    indeterminate: false,
    loaderVisible: true,
    request: {
      repoId: REPO_ID,
      executionHostId: 'local',
      name: 'feat-20261229-a3f8c2d1',
      setupDecision: 'inherit',
      agent,
      agentLaunchRoute: 'structured-native-chat',
      pendingFirstAgentMessageRename: false,
      note: '',
      startupPlan: null,
      quickPrompt: '',
      quickTelemetry: null,
      suppressTerminalFocusOnCompletion: true
    },
    ...patch
  }
  return defineFixture({
    width: 720,
    ...(options?.setup ? { setup: options.setup } : {}),
    store: {
      pendingWorktreeCreations: { [CREATION_ID]: entry },
      ...(options?.withRepo
        ? {
            repos: [FIXTURE_REPO],
            worktreesByRepo: { [REPO_ID]: [FIXTURE_MAIN_WORKTREE] }
          }
        : {}),
      ...(options?.showComposerDetails !== undefined
        ? {
            settings: {
              ...getDefaultSettings('/tmp'),
              nativeChatComposerDetails: options.showComposerDetails
            }
          }
        : {})
    },
    render: () => (
      <div className="relative h-[420px]">
        <PendingNativeChatCreation creationId={CREATION_ID} />
      </div>
    ),
    ...(options?.interact ? { interact: options.interact } : {})
  })
}

export const antigravityCreatingWorktree = frame('antigravity')

export const deepSeekCheckingOut = frame('dsh', {
  checkoutProgress: { percent: 62, completed: 1_240, total: 2_000 }
})

export const runtimeHostSettingUp = frame('codex', { indeterminate: true })

export const openingChat = frame('claude', {
  chatInputHandedOff: true,
  chatHandedOffAt: Date.now() - 1_000
})

export const undecidedMainCheckout = frame(
  'codex',
  { chatLocation: 'undecided' },
  { withRepo: true, showComposerDetails: true }
)

export const undecidedWorktree = frame(
  'codex',
  { chatLocation: 'undecided' },
  {
    withRepo: true,
    showComposerDetails: true,
    interact: async (el) => {
      const checkbox = el.querySelector<HTMLButtonElement>('[data-pending-chat-worktree-checkbox]')
      checkbox?.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
      const branchTrigger = el.querySelector<HTMLButtonElement>(
        '[data-pending-chat-base-branch-trigger]'
      )
      branchTrigger?.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
)

export const undecidedWorktreeNameOpen = frame(
  'codex',
  { chatLocation: 'undecided' },
  {
    withRepo: true,
    showComposerDetails: true,
    interact: async (el) => {
      const checkbox = el.querySelector<HTMLButtonElement>('[data-pending-chat-worktree-checkbox]')
      checkbox?.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
      const nameTrigger = el.querySelector<HTMLButtonElement>(
        '[data-pending-chat-worktree-name-trigger]'
      )
      nameTrigger?.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
)

export const undecidedWorktreeReadOnly = frame(
  'codex',
  { chatLocation: 'worktree', heldChatMessage: 'Implement the location bar' },
  { withRepo: true, showComposerDetails: true }
)

export const undecidedDetailsHidden = frame(
  'codex',
  { chatLocation: 'undecided' },
  { withRepo: true, showComposerDetails: false }
)

export const undecidedProviderSwitcher = frame(
  'codex',
  { chatLocation: 'undecided' },
  {
    withRepo: true,
    showComposerDetails: true,
    interact: async (el) => {
      const trigger = el.querySelector<HTMLButtonElement>('[data-agent-icon]')?.closest('button')
      trigger?.click()
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
)
