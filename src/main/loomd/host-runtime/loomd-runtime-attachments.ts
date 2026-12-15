import type { LoomRuntimeService } from '../../runtime/loom-runtime'
import type { BackendServiceCleanup } from '../../backend/service-composition'
import type { Store } from '../../persistence/loading-store/store'
import type { AiVaultSearchSettings } from '../../../shared/ai-vault/search/ai-vault-search-settings'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { LOOM_LAYOUT_OWNER_IS_MAIN } from '../../../shared/workspace-layout/layout-owner-switch'
import { loomdServedProfileId } from '../loomd-served-profile'
import { GoogleConnect, installGoogleConnect } from '../../google/google-connect'
import { installHostDaemonProviderRelayRoute } from '../../provider-relay/host-daemon-provider-relay-route'
import { admitLoomdProviderRelaySpawn } from '../host-lifecycle/managed-stop/loomd-stop-terminal-admission'

/** Before the chat journal opens, so chats kept by the daemon across an loomd restart reattach. */
export function installLoomdDaemonProviderRelayRoute(
  daemonStartup: Promise<unknown>,
  store: Pick<Store, 'getSettings' | 'getBots'>
): boolean {
  return installHostDaemonProviderRelayRoute({
    daemonReady: () => daemonStartup,
    appVersion: getAppEnvironment().getVersion(),
    settings: () => store.getSettings(),
    bots: () => store.getBots(),
    admitSpawn: admitLoomdProviderRelaySpawn
  })
}

/** Wires store-backed runtime services that loomd owns once the runtime is constructed. */
export async function attachLoomdRuntimeServices(args: {
  runtime: LoomRuntimeService
  store: Store
  registerCleanup: (cleanup: BackendServiceCleanup) => void
  attachAccounts: () => void
}): Promise<void> {
  const { runtime, store, registerCleanup } = args
  // Agent detection answers RPC before release reclaim, and must count Loom's copies then too.
  const { provideManagedAgentDetection } =
    await import('../../runtime/rpc/methods/host-management/managed-copy-detection')
  provideManagedAgentDetection()

  const { installFirstWorkRenameHookSubscription } =
    await import('../../agent-hooks/first-work/first-work-rename-hook-subscription')
  const { firstWorkRenameDeps } =
    await import('../../agent-hooks/first-work/first-work-rename-runtime')
  registerCleanup(installFirstWorkRenameHookSubscription(firstWorkRenameDeps(store, runtime)))
  const { installAgentTurnWorktreeActivity } =
    await import('../../agent-hooks/runtime/agent-turn-worktree-activity')
  registerCleanup(installAgentTurnWorktreeActivity())

  args.attachAccounts()
  const { wireGitHubIssueLinkTitleFill } =
    await import('../../github/workspace-links/github-issue-link-title-wiring')
  registerCleanup(wireGitHubIssueLinkTitleFill(store, runtime))
  // No renderer writes this host's PR cache; served reads fill it for worktree.ps and cleanup (#50758).
  const { installHostPRCache } =
    await import('../../github/pull-requests/refresh/host-pr-cache-backfill')
  installHostPRCache(store, runtime)
  const profileId = loomdServedProfileId()
  if (profileId) {
    runtime.serveLoomProfile(profileId)
  }
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
  // Agents here set Google up through a paired desktop's browser; their key and secret stay here.
  const { installGoogleSetupHostWatch } = await import('../../google/google-setup-host-watch')
  registerCleanup(installGoogleSetupHostWatch(runtime))
}

/** Starts session search and live agent-state rules. */
export async function startLoomdHostSearchAndModels(
  store: Store,
  userDataPath: string
): Promise<{ apply(settings: AiVaultSearchSettings): void; dispose(): void } | null> {
  const { installLoomdSessionSearchService } = await import('./loomd-session-search')
  const { sessionSearchScopeCatalogFromStore } =
    await import('../../ai-vault-search/scope/session-search-store-scope-catalog')
  const sessionSearch = await installLoomdSessionSearchService({
    userDataPath,
    getSettings: () => store.getSettings(),
    // Workspace/Project scopes resolve through this host's own registrations, read per search.
    getScopeCatalog: () => sessionSearchScopeCatalogFromStore(store, LOCAL_EXECUTION_HOST_ID)
  })
  getAppEnvironment().onWillQuit(() => sessionSearch?.dispose())

  const { startAgentStateRulesLiveUpdates } =
    await import('../../runtime/agent-state-rules/agent-state-rules-live-update')
  startAgentStateRulesLiveUpdates(store, (rules) =>
    console.info(`[loomd] agent state rules ${rules.version} (${rules.source})`)
  )
  return sessionSearch
}

export async function repairLoomdDuplicatePtyPanes(
  store: Store,
  runtime: LoomRuntimeService
): Promise<void> {
  if (!LOOM_LAYOUT_OWNER_IS_MAIN) {
    return
  }
  const { repairDuplicatePtyPanesOnStart } =
    await import('../../runtime/terminal/identity/moved-pane-owner-rekey')
  // Wait behind earlier writes and persist repair before reconciliation/RPC admission.
  await repairDuplicatePtyPanesOnStart(store, runtime)
}

/** First RPC clients must see a fully published graph. */
export async function publishLoomdRuntimeGraph(runtime: LoomRuntimeService): Promise<void> {
  const { publishHeadlessRuntimeGraph } =
    await import('../../runtime/session-graph/headless-runtime-graph')
  publishHeadlessRuntimeGraph(runtime)
  // Only the runtime can identify running shells and install deferred migrated history.
  void runtime.installPendingLoomdMigrationShellHistory().catch((error: unknown) => {
    console.error('[loomd-migration] installing pending shell history failed:', error)
  })
}

export async function startLoomdManagedRuntimeReleases(runtime: LoomRuntimeService): Promise<void> {
  const { reclaimManagedRuntimeReleasesAtLaunch, startManagedRuntimeAutoUpdates } =
    await import('../../runtime/rpc/methods/host-management/managed-runtime-install')
  reclaimManagedRuntimeReleasesAtLaunch(runtime)
  startManagedRuntimeAutoUpdates()
}

export function registerLoomdRuntimeShutdownSteps(
  runtime: LoomRuntimeService,
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): void {
  // Run after RPC stops; later dismissal records save synchronously until exit.
  registerCleanup(() => runtime.closeNotificationDismissals())
  // Stop recovery retries before final profile flush.
  registerCleanup(() => runtime.stopRestoredMailRedrive())
  registerCleanup(() => runtime.stopLegacyWorkerTerminalRecovery())
}
