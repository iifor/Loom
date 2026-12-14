import type { BackendCoreHost } from './core-runtime'
import type { LoomdHandle } from '../loomd/serve-startup/loomd-start-contract'
import type { BackendCoreProfileShutdown } from './core-profile-shutdown'
import { prepareBackendDaemon } from './core-daemon-startup'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  startLoomdAgentSessionRecordStoreOpen,
  stopLoomdStructuredAgentSessions
} from '../loomd/host-lifecycle/loomd-lifecycle'
import type { BackendServiceCleanup } from './service-composition'
import { bindLoomdStopTerminalAdmission } from '../loomd/host-lifecycle/managed-stop/loomd-stop-terminal-admission'
import { beginLoomdIdleExit } from '../loomd/host-lifecycle/idle-exit/loomd-managed-idle-exit-host'
import {
  loomdSchedulersKeepHostBusy,
  startLoomdSchedulers
} from '../loomd/host-runtime/loomd-schedulers'
import {
  changedAiVaultSearchSettings,
  type AiVaultSearchSettings
} from '../../shared/ai-vault/search/ai-vault-search-settings'
import { adoptWslHostLoginEnvironmentLogged } from '../loomd/host-runtime/loomd-wsl-host-login-environment'
import { createLoomdStartupTimingForHost } from '../loomd/diagnostics/loomd-startup-timing'
import { restoreLoomdTerminalAuthority } from '../loomd/host-runtime/loomd-restored-terminal-authority'
import { installLoomdFeatureReadiness } from '../runtime/rpc/startup/loomd-readiness'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  commitLoomdCandidateWithHealth,
  loomdCandidateUncommitted
} from '../loomd/host-lifecycle/loomd-supervisor-channel'
import { installLoomdConnectorHost } from '../loomd/loomd-loom-account'
import {
  attachLoomdRuntimeServices,
  installLoomdDaemonProviderRelayRoute,
  publishLoomdRuntimeGraph,
  registerLoomdRuntimeShutdownSteps,
  repairLoomdDuplicatePtyPanes,
  startLoomdHostSearchAndModels,
  startLoomdManagedRuntimeReleases
} from '../loomd/host-runtime/loomd-runtime-attachments'

export async function activateBackendRuntime(
  host: BackendCoreHost,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  profileShutdown: BackendCoreProfileShutdown,
  setObservabilityCleanup: (close: () => Promise<void>) => void
): Promise<Pick<LoomdHandle, 'readiness'>> {
  const { time: timed, report } = createLoomdStartupTimingForHost(host.onProgress)
  // Overlap login-shell probing with imports and store startup.
  const loginEnvironment = adoptWslHostLoginEnvironmentLogged()
  const { ready: daemonStartup } = await prepareBackendDaemon(
    loginEnvironment,
    timed,
    registerCleanup
  )
  const { attachSharedRuntimeHostPorts, bindSharedRuntimeAgentHooks, createSharedLoomRuntime } =
    await import('./shared-runtime-construction')
  const { createLoomdRuntimeRpcServer } = await import('../loomd/host-runtime/loomd-runtime-rpc')
  const { registerHeadlessPtyRuntime } = await import('../ipc/pty/register-headless-runtime')
  const { getLocalPtyProvider } = await import('../ipc/pty/provider/registry')
  const { installLoomdObservability } = await import('../loomd/diagnostics/loomd-observability')
  setObservabilityCleanup(installLoomdObservability())
  const { ServeReadinessPublisher } = await import('../server/serve-readiness')
  const { servePublishMode } = await import('../server/serve-pairing-readiness')
  const { buildLoomdServeReadiness } = await import('../loomd/serve-startup/loomd-serve-readiness')
  const { createLoomdProfileStateStartup } =
    await import('../loomd/profile-state/loomd-profile-state-startup')
  const { daemonOwnsFreshPersistentPtys } =
    await import('../daemon/providers/lifecycle/daemon-provider-state')
  const { resolveDaemonSessionScrollbackRows } =
    await import('../daemon/sessions/daemon-session-scrollback-window')
  const { collectLoomdHealth } = await import('../loomd/diagnostics/loomd-health')
  const { agentHookServer } = await import('../agent-hooks/server/agent-hook-server')
  await import('../agent-hooks/installation/managed-agent-hook-controls')
  const { installHookStatusSessionTabsRepublish } =
    await import('../agent-hooks/runtime/hook-status-session-tabs-republish')
  const { startLoomdAgentHookServer, startLoomdManagedAgentHooks, stopLoomdAgentListeners } =
    await import('../loomd/host-runtime/loomd-managed-agent-hooks')
  const { AgentStatusObservedPaneIdentities, AgentStatusObservedPaneIdentityCapture } =
    await import('../runtime/terminal/identity/agent-status-observed-pane-identity')

  const { disposeWatcherProcessAndWait } =
    await import('../ipc/filesystem/watcher-process/parcel-watcher-process')

  let uninstallHookStatusRepublish = (): void => {}
  let uninstallObservedStatusIdentity = (): void => {}
  // Cleanups run in reverse: RPC, then recovery and watchers, then the final flush; the daemon
  // disconnect, registered above, runs last.
  // Registered first so it runs after every consumer of the orchestration database has stopped: a reclaim
  // commit while one still reads would rebuild its history caches on this thread.
  let returnFreePagesAtStop: (() => Promise<void>) | undefined
  registerCleanup(({ failed }) => (failed ? undefined : returnFreePagesAtStop?.()))
  registerCleanup(() => stopLoomdAgentListeners(agentHookServer))
  registerCleanup(() => uninstallHookStatusRepublish())
  registerCleanup(() => uninstallObservedStatusIdentity())
  registerCleanup(profileShutdown.finalize)
  registerCleanup(stopLoomdStructuredAgentSessions)
  registerCleanup(() => disposeWatcherProcessAndWait())
  // An update's download, staging and collection must not outlive the host that started them.
  const { startLoomdDesktopPushService } = await import('../loomd/host-runtime/loomd-desktop-push')

  const runtimeUserDataPath = getAppEnvironment().getPath('userData')
  const { startEventLoopDelayProbe } = await import('../diagnostics/event-loop-delay-probe')
  startEventLoopDelayProbe('loomd', runtimeUserDataPath)
  await timed('cli-launcher', () => host.prepareCliLauncher()).catch((error: unknown) => {
    console.warn('[loomd] Could not prepare the profile CLI launcher', error)
  })
  const idleExitStartup = beginLoomdIdleExit(runtimeUserDataPath)
  const { applyLoomdSessionScannerIdleTimeout } =
    await import('../loomd/host-runtime/loomd-session-scanner-idle')
  await applyLoomdSessionScannerIdleTimeout()
  // Initialize sealing before Store load unseals protected settings.
  await timed('secret-store', () => host.prepareSecrets(runtimeUserDataPath))
  const { store: profileStore, authority: profileStateAuthority } = await timed('profile', () =>
    createLoomdProfileStateStartup(runtimeUserDataPath)
  )
  profileShutdown.store = profileStore
  installLoomdDaemonProviderRelayRoute(daemonStartup, profileStore)
  const { installLoomdUsageService } = await import('../loomd/host-runtime/loomd-usage-service')
  const usageClients = installLoomdUsageService(profileStore, runtimeUserDataPath, registerCleanup)
  registerCleanup(() => worktreeRemovalLifetime.close())
  await timed('worktree-removals', () => prepareWorktreeRemovalsForStore(profileStore))
  const observedPaneIdentities = new AgentStatusObservedPaneIdentities()
  const observedStatusCapture = new AgentStatusObservedPaneIdentityCapture(observedPaneIdentities)
  uninstallObservedStatusIdentity = agentHookServer.subscribeEnrichedStatus((enriched) =>
    observedStatusCapture.observe(enriched)
  )
  // Subscribe before hooks start so early turns are counted.
  const { startLoomdStats } = await import('../loomd/host-runtime/loomd-stats')
  const stats = startLoomdStats(runtimeUserDataPath, agentHookServer, registerCleanup, profileStore)
  await startLoomdAgentHookServer(agentHookServer, {
    env: 'production',
    userDataPath: runtimeUserDataPath,
    statusHooksEnabled: isAgentStatusHooksEnabled(profileStore.getSettings()),
    // A candidate that is rejected is restored from a snapshot, so it must accept no agent's work until it commits.
    holdIngress: loomdCandidateUncommitted()
  })

  // Reconcile, daemon and runtime all consume this environment.
  await timed('login-env-wait', () => loginEnvironment)
  const managedAgentHooks = startLoomdManagedAgentHooks(
    profileStore,
    (enabled) => agentHookServer.setStatusHooksEnabled(enabled),
    registerCleanup
  )

  // Boots the chat writer during the daemon wait, after login env; restoration consumes this attempt.
  const { installLegacyJournalRetirementRelay } =
    await import('../native-chat/agent-session-journal/journal-legacy-retirement-relay')
  registerCleanup(installLegacyJournalRetirementRelay())
  const chatJournal = await startLoomdAgentSessionRecordStoreOpen(profileStore)

  // Install the daemon provider before PTY handlers can route their first call.
  await daemonStartup

  // Runtime constructor callbacks use this index only after it is installed.
  let sessionSearch: { apply(settings: AiVaultSearchSettings): void; dispose(): void } | null = null
  const { loomdCodexAccountHomes } =
    await import('../loomd/account-launch/loomd-codex-account-homes')
  const getSettings = () => profileStore.getSettings()
  const codexAccountHomes = loomdCodexAccountHomes(getSettings, registerCleanup)

  // Gates open where each phase finishes today; RPC starts after all of them.
  const featureReadiness = installLoomdFeatureReadiness()
  const { createLoomdAccountServices } =
    await import('../loomd/account-launch/loomd-account-services')
  const accountLaunch = createLoomdAccountServices({
    store: profileStore,
    setClaudeStatusLineListener: (listener) =>
      agentHookServer.setClaudeStatusLineListener(listener),
    registerCleanup,
    clientCodexHomes: codexAccountHomes
  })
  const { loadAgentSessionClaimSigner } =
    await import('../runtime/agent-session/ownership/agent-session-claim-identity')
  const { createLoomdPairedEnvironmentOptions } =
    await import('../loomd/host-runtime/loomd-paired-environment-options')
  const pairedEnvironments = createLoomdPairedEnvironmentOptions()
  const getAdditionalCodexHomePaths = (): readonly string[] => [
    ...codexAccountHomes.listSessionHomes(),
    ...(accountLaunch?.listCodexSessionHomes() ?? [])
  ]
  const { runtime } = createSharedLoomRuntime({
    store: profileStore,
    stats,
    agentSessionClaimSigner: loadAgentSessionClaimSigner(runtimeUserDataPath, runtimeUserDataPath),
    agentHookServer,
    observedPaneIdentities,
    legacyStructuredSessionTabIds: chatJournal.open.legacySessionTabIds,
    accounts: {
      getAdditionalAiVaultCodexHomePaths: getAdditionalCodexHomePaths,
      ...accountLaunch?.runtimeDeps
    },
    pairedEnvironments: pairedEnvironments.runtimeOptions,
    ptyHost: {
      canRecoverPersistentLocalPtys: () => daemonOwnsFreshPersistentPtys(),
      headlessTerminalScrollbackRows: resolveDaemonSessionScrollbackRows()
    },
    applySessionSearchSettings: (before, after) => {
      const next = changedAiVaultSearchSettings(before, after)
      if (next) {
        sessionSearch?.apply(next)
      }
    }
  })
  bindLoomdStopTerminalAdmission(runtime.terminalUpdateAdmission)
  profileShutdown.paneGrids = profileShutdown.paintLedger = runtime
  runtime.beginStructuredAgentSessionStartupOpen(chatJournal.maintenanceAfter, chatJournal.open)
  const relay = await attachLoomdRuntimeServices({
    runtime,
    store: profileStore,
    registerCleanup,
    attachAccounts: () => accountLaunch?.attachToRuntime(runtime)
  })
  // A headless host dials its own paired servers; one removed by `loom environment rm` must stop.
  const { watchRemovedRuntimeEnvironmentTransports } =
    await import('../ipc/runtime-environments/catalog/runtime-environment-removed-transports')
  registerCleanup(watchRemovedRuntimeEnvironmentTransports(runtimeUserDataPath))
  // Restore prior desktop-pushed account selection before automations or CLI launches.
  const { restoreLoomdHostAccountLaunchEnv } =
    await import('../loomd/account-launch/loomd-host-account-launch-env-store')
  restoreLoomdHostAccountLaunchEnv(runtime, runtimeUserDataPath)
  featureReadiness.open('accounts')
  sessionSearch = await startLoomdHostSearchAndModels(profileStore, runtimeUserDataPath)
  featureReadiness.open('sessionSearch')
  await repairLoomdDuplicatePtyPanes(profileStore, runtime)

  // Status changes must republish session.tabs to paired clients.
  uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => runtime
  )
  registerCleanup(runtime.attachAgentStatusStore(agentHookServer))

  // Headless registration threads Store into persistence; account homes prefer client then host selection.
  // WSL has no host selection and keeps the desktop-prepared environment.
  await registerHeadlessPtyRuntime(
    runtime,
    async (target, launchEnv, context) =>
      (await codexAccountHomes.selectLaunchHome(target, launchEnv, context)) ??
      (accountLaunch ? accountLaunch.prepareCodexHome(target, launchEnv, context) : null),
    () => profileStore.getSettings(),
    accountLaunch?.prepareClaudeAuth,
    profileStore,
    accountLaunch?.prepareCodexSessionResume
  )

  // Recover browser/orchestration authority before clients attach to the runtime graph.
  attachSharedRuntimeHostPorts(runtime, {})

  await restoreLoomdTerminalAuthority(runtime, timed, featureReadiness)
  runtime.agentTransitions.seedRestoredRows()
  void runtime.sidebarFacts?.reconcileSortStampTiers(getLocalPtyProvider())

  registerLoomdRuntimeShutdownSteps(runtime, registerCleanup)
  returnFreePagesAtStop = async () => {
    const { maintainOrchestrationDbAtQuit } =
      await import('../runtime/orchestration/db/maintenance/orchestration-db-incremental-conversion')
    await maintainOrchestrationDbAtQuit(runtime, { convert: false })
  }

  // Recovery establishes terminal/dispatch identities before fencing observations.
  observedStatusCapture.attach(runtime)
  bindSharedRuntimeAgentHooks(runtime, agentHookServer, observedPaneIdentities)
  await publishLoomdRuntimeGraph(runtime)

  const connector = await installLoomdConnectorHost(runtime, profileStore, registerCleanup)

  const rpc = createLoomdRuntimeRpcServer(runtime, runtimeUserDataPath, host.options)
  pairedEnvironments.bindRpc(rpc)
  runtime.setAgentSenderPeerKey(() => rpc.getE2EEPublicKey())
  // Stop RPC before cleanup can tear down writers and runtime state.
  registerCleanup(() => rpc.stop())
  await timed('rpc', () => rpc.start())
  // Nothing below may reach a client until a candidate's supervisor has durably committed it.
  const collectHealth = await commitLoomdCandidateWithHealth(
    () =>
      collectLoomdHealth(
        getAppEnvironment().getVersion(),
        profileStateAuthority,
        idleExitStartup.previousIdleStop
      ),
    () => ({
      pid: process.pid,
      runtimeId: runtime.getRuntimeId(),
      boundEndpoint: rpc.getWebSocketEndpoint()
    })
  )
  rpc.openCommittedAdmission()
  await agentHookServer.openHeldIngress()
  worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  void import('../workspaces/removal/worktree-trash')
    .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
      sweepStaleWorktreeTrash(
        await collectWorktreeTrashSweepRoots(profileStore.getRepos(), profileStore.getSettings(), {
          signal: worktreeRemovalLifetime.signal
        }),
        { signal: worktreeRemovalLifetime.signal }
      )
    )
    .catch((error) => {
      console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
    })
  const { automations } = startLoomdSchedulers(runtime, profileStore, usageClients, registerCleanup)
  connector.connect()
  relay.start(rpc)
  startLoomdDesktopPushService(runtime, rpc)
  console.error('[loomd] Local runtime socket ready')

  const readiness = await buildLoomdServeReadiness({
    options: host.options,
    runtimeId: runtime.getRuntimeId(),
    rpc,
    collectHealth
  })

  await new ServeReadinessPublisher().publish(readiness, servePublishMode(host.options))
  // Background chat-journal maintenance, CI-line watches and runtime release reclaim start once this host is serving.
  chatJournal.serving(runtime)
  await startLoomdManagedRuntimeReleases(runtime)
  report()
  managedAgentHooks.readinessPublished()

  await idleExitStartup.start({
    rpc,
    agentStates: () => agentHookServer.getStatusSnapshot(),
    hasStagedMigration: () => profileStore.hasStagedLoomdMigrationCatalog(),
    automationsBusy: () => loomdSchedulersKeepHostBusy(runtime, profileStore),
    emulatorsBusy: async () =>
      (await runtime.getEmulatorBridge()?.hasLiveManagedSessions()) ?? false,
    registerCleanup
  })
  host.exposeRuntime?.(runtime, profileStore, { stats, automations, getAdditionalCodexHomePaths })
  return { readiness }
}
