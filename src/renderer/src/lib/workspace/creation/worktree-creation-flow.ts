import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import {
  findPendingLinkedWorkItemCreationId,
  pendingCreationChatDraftScopeKey,
  type WorktreeCreationPhase,
  type WorktreeCreationRequest
} from '@/lib/workspace/creation/pending-worktree-creation'
import { updateNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { promptTextContent } from '@/components/native-chat/composer/editor/native-chat-prompt-document-text'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  isInstantFolderWorktreeCreation,
  showWorktreeCreationError
} from '@/lib/workspace/creation/worktree-creation-surface'
import { executeWorktreeCreation } from '@/lib/workspace/creation/worktree-creation-flow-execute'
import {
  getInitialWorktreeCreationPhase,
  getWorktreeCreationIndeterminate
} from '@/lib/workspace/creation/worktree-creation-flow-startup'
import { formatWorkspaceCreateError } from '@/lib/workspace/creation/workspace-create-error-format'

import { pendingChatAccountOwner } from '../ownership/visible-account-surface'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { getWorktreeGitIdentityDisplay } from '../../../../../shared/worktree/row-display/git-identity-display'
import type { ChatLocation } from './chat-location'

type ContinueBackgroundWorktreeCreationOptions = {
  revealCreationSurface?: boolean
}

// Contain fire-and-forget rejections or pending creation UI remains stuck without errors.
function startWorktreeCreation(creationId: string, request: WorktreeCreationRequest): void {
  const originView = useAppStore.getState().activeView
  executeWorktreeCreation(creationId, request, originView).catch((error: unknown) => {
    console.error('worktree create: unhandled failure', creationId, error)
    const store = useAppStore.getState()
    if (!store.pendingWorktreeCreations[creationId]) {
      return
    }
    showWorktreeCreationError(store, creationId, originView, formatWorkspaceCreateError(error))
  })
}

// The chat composer shows before the worktree exists, so a linked item's draft starts there.
function seedPendingChatDraft(
  creationId: string,
  request: WorktreeCreationRequest,
  prior?: WorktreeCreationRequest
): void {
  const draft = request.launchDraftPrompt
  if (
    !draft ||
    draft === prior?.launchDraftPrompt ||
    request.promptDelivery !== 'draft' ||
    request.agentLaunchRoute !== 'structured-native-chat'
  ) {
    return
  }
  updateNativeChatComposerDraft(
    pendingCreationChatDraftScopeKey(creationId),
    { text: draft, document: promptTextContent(draft) },
    'immediate'
  )
}

function revealPendingCreation(
  creationId: string,
  request: WorktreeCreationRequest,
  phase: WorktreeCreationPhase,
  chatFirst = false
): void {
  const store = useAppStore.getState()
  const indeterminate = getWorktreeCreationIndeterminate(request)
  const loaderVisible = !(
    isInstantFolderWorktreeCreation(store, request) &&
    phase !== 'preparing' &&
    phase !== 'provisioning-vm'
  )
  store.beginPendingWorktreeCreation({
    creationId,
    ...(chatFirst ? { chatLocation: 'undecided' as const } : {}),
    phase,
    status: 'creating',
    startedAt: Date.now(),
    indeterminate,
    loaderVisible,
    request
  })
  seedPendingChatDraft(creationId, request)
  // Creation UI renders only in terminal view; activate it before publishing the panel.
  if (loaderVisible) {
    store.setActiveView('terminal')
  }
  store.setSidebarOpen(true)
}

/** Start creation without blocking the composer; the pending panel owns preparation and errors. */
export function runBackgroundWorktreeCreation(request: WorktreeCreationRequest): string {
  const store = useAppStore.getState()
  const existingCreationId = findPendingLinkedWorkItemCreationId(
    store.pendingWorktreeCreations,
    request
  )
  if (existingCreationId) {
    store.updatePendingWorktreeCreation(existingCreationId, { loaderVisible: true })
    store.setActivePendingWorktreeCreation(existingCreationId)
    store.setActiveView('terminal')
    store.setSidebarOpen(true)
    return existingCreationId
  }
  // Plain-HTTP LAN clients lack randomUUID; createBrowserUuid uses getRandomValues fallback.
  const creationId = createBrowserUuid()
  revealPendingCreation(creationId, request, getInitialWorktreeCreationPhase(request))
  startWorktreeCreation(creationId, request)
  return creationId
}

/** Stage a pending entry before async preflight so the UI shows immediate progress. */
export function beginBackgroundWorktreePreparation(
  request: WorktreeCreationRequest,
  chatFirst = false
): string {
  const creationId = createBrowserUuid()
  revealPendingCreation(creationId, request, 'preparing', chatFirst)
  return creationId
}

/** Continue a staged pending entry once async preflight has produced a final request. */
export function continueBackgroundWorktreeCreation(
  creationId: string,
  request: WorktreeCreationRequest,
  options: ContinueBackgroundWorktreeCreationOptions = {}
): boolean {
  const store = useAppStore.getState()
  const staged = store.pendingWorktreeCreations[creationId]
  if (!staged) {
    return false
  }
  seedPendingChatDraft(creationId, request, staged.request)
  // Remote creates emit no phases; use captured submit-owner progress mode so Retry cannot change with focused runtime.
  store.updatePendingWorktreeCreation(creationId, {
    phase: getInitialWorktreeCreationPhase(request),
    status: 'creating',
    startedAt: Date.now(),
    error: undefined,
    errorHelp: undefined,
    provisioningLog: undefined,
    checkoutProgress: undefined,
    request
  })
  // Late background preflight preserves pending rows without reselecting creation after navigation.
  if (options.revealCreationSurface !== false) {
    store.setActivePendingWorktreeCreation(creationId)
    store.setActiveView('terminal')
    store.setSidebarOpen(true)
  }
  startWorktreeCreation(creationId, request)
  return true
}

function resolveWorktreeBaseBranchFromCurrentCheckout(
  store: ReturnType<typeof useAppStore.getState>,
  creationId: string,
  request: WorktreeCreationRequest
): WorktreeCreationRequest {
  const owner = pendingChatAccountOwner(store, creationId)
  if (!owner.sourceWorktreeId) {
    return request
  }
  const row = findKnownWorktreeById(
    {
      repos: store.repos,
      projectGroups: store.projectGroups,
      floatingWorkspacePath: store.floatingWorkspacePath,
      worktreesByRepo: selectWorktreesByRepo(store),
      folderWorkspaces: selectFolderWorkspaces(store),
      detectedWorktreesByRepo: selectDetectedWorktreesByRepo(store)
    },
    owner.sourceWorktreeId,
    owner.hostId ?? undefined
  )
  const identity = row
    ? getWorktreeGitIdentityDisplay({ branch: row.branch, head: row.head })
    : null
  if (identity?.kind !== 'branch') {
    return request
  }
  return { ...request, baseBranch: `refs/heads/${identity.branchName}` }
}

export function startProjectChat(creationId: string, location: ChatLocation): void {
  const store = useAppStore.getState()
  const entry = store.pendingWorktreeCreations[creationId]
  if (
    !entry?.chatLocation ||
    entry.heldChatMessage === undefined ||
    (entry.chatLocation !== 'undecided' && entry.status !== 'error')
  ) {
    return
  }
  store.updatePendingWorktreeCreation(creationId, {
    chatLocation: location,
    status: 'creating',
    error: undefined,
    errorHelp: undefined
  })
  if (location === 'worktree') {
    const request = entry.request.baseBranch
      ? entry.request
      : resolveWorktreeBaseBranchFromCurrentCheckout(store, creationId, entry.request)
    continueBackgroundWorktreeCreation(creationId, request)
    return
  }
  const id = pendingChatAccountOwner(store, creationId).sourceWorktreeId
  if (!id) {
    store.updatePendingWorktreeCreation(creationId, {
      status: 'error',
      error: translate(
        'auto.components.worktree.creation.PendingNativeChatCreation.unavailable',
        'Main checkout unavailable'
      )
    })
    return
  }
  store.updatePendingWorktreeCreation(creationId, {
    worktreeId: id,
    chatInputHandedOff: true,
    chatHandedOffAt: Date.now()
  })
  void openWorktreeChat(creationId, id, entry.request).catch((error) => {
    showWorktreeCreationError(
      useAppStore.getState(),
      creationId,
      'terminal',
      formatWorkspaceCreateError(error)
    )
  })
}

/** Re-run a failed creation from its panel, reusing the captured request. */
export function retryBackgroundWorktreeCreation(creationId: string): void {
  const store = useAppStore.getState()
  const entry = store.pendingWorktreeCreations[creationId]
  if (entry?.status !== 'error') {
    return
  }
  if (entry.chatLocation === 'main') {
    startProjectChat(creationId, 'main')
    return
  }
  if (entry.chatInputHandedOff && entry.worktreeId) {
    store.updatePendingWorktreeCreation(creationId, {
      status: 'creating',
      error: undefined,
      errorHelp: undefined
    })
    store.setActivePendingWorktreeCreation(creationId)
    store.setActiveView('terminal')
    void openWorktreeChat(creationId, entry.worktreeId, entry.request)
    return
  }
  store.updatePendingWorktreeCreation(creationId, {
    status: 'creating',
    loaderVisible: true,
    startedAt: Date.now(),
    phase: getInitialWorktreeCreationPhase(entry.request),
    error: undefined,
    errorHelp: undefined,
    provisioningLog: undefined,
    environmentCheck: undefined,
    checkoutProgress: undefined,
    worktreeId: undefined,
    chatHandedOffAt: undefined
  })
  store.setActivePendingWorktreeCreation(creationId)
  store.setActiveView('terminal')
  store.setSidebarOpen(true)
  startWorktreeCreation(creationId, entry.request)
}

async function openWorktreeChat(
  creationId: string,
  worktreeId: string,
  request: WorktreeCreationRequest
): Promise<void> {
  const { launchStructuredWorktreeSession } = await import('./worktree-creation-structured-session')
  const result = await launchStructuredWorktreeSession({
    creationId,
    worktreeId,
    request,
    agentLaunchRoute: 'structured-native-chat',
    shouldActivateOnCompletion: true,
    activation: false,
    primaryTabId: null
  })
  if (result.cancelled || result.retainedInput) {
    return
  }
  const { completeWorktreeCreation } = await import('./worktree-creation-completion')
  await completeWorktreeCreation({
    creationId,
    worktreeId,
    request,
    structuredLaunchAccepted: true,
    activation: result.activation,
    primaryTabId: result.primaryTabId,
    backendSpawned: false,
    hostPlannedStartup: false,
    focusOnCompletion: false
  })
}
