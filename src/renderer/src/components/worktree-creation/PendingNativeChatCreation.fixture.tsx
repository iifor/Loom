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
      name: 'ui-fixes',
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
      ...(options?.withRepo ? { repos: [FIXTURE_REPO] } : {}),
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

export const undecidedWorktree = frame(
  'codex',
  { chatLocation: 'undecided' },
  { withRepo: true, showComposerDetails: true }
)

export const undecidedMainCheckout = frame(
  'codex',
  { chatLocation: 'undecided' },
  {
    withRepo: true,
    showComposerDetails: true,
    interact: async (el) => {
      const trigger = el.querySelector<HTMLButtonElement>('[data-pending-chat-location-trigger]')
      trigger?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 100))
      const mainItem = document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[1]
      mainItem?.click()
    }
  }
)

export const undecidedLocationMenuOpen = frame(
  'codex',
  { chatLocation: 'undecided' },
  {
    withRepo: true,
    showComposerDetails: true,
    interact: async (el) => {
      const trigger = el.querySelector<HTMLButtonElement>('[data-pending-chat-location-trigger]')
      trigger?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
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
