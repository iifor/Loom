import type { z } from 'zod'
import type { addRepoDefaultCheckoutHandoffSchema } from './schemas/telemetry-repository-event-schemas'
import type { agentStartedSchema } from './schemas/telemetry-app-event-schemas'
import type { chatHistoryCleanupRunSchema } from './schemas/telemetry-deleted-chats-event-schemas'
import type {
  codexServerLaunchedSchema,
  codexSharedServerProblemSchema
} from './schemas/telemetry-daemon-runtime-event-schemas'
import type {
  daemonPtyCwdVerdictSchema,
  remoteOutboundBudgetCloseSchema
} from './schemas/telemetry-daemon-event-schemas'
import type {
  onboardingFeatureSetupRunSchema,
  onboardingFeatureSetupTerminalOpenedSchema,
  onboardingFeatureSetupToggledSchema,
  onboardingTaskSourcesSnapshotSchema
} from './schemas/telemetry-onboarding-event-schemas'
import type {
  worktreeCardStyleChangedSchema,
  worktreeCardsIntroActionSchema
} from './schemas/telemetry-worktree-card-event-schemas'

type EventMap = {
  add_repo_default_checkout_handoff: z.infer<typeof addRepoDefaultCheckoutHandoffSchema>
  agent_started: z.infer<typeof agentStartedSchema>
  chat_history_cleanup_run: z.infer<typeof chatHistoryCleanupRunSchema>
  codex_server_launched: z.infer<typeof codexServerLaunchedSchema>
  codex_shared_server_problem: z.infer<typeof codexSharedServerProblemSchema>
  daemon_pty_cwd_denied: z.infer<typeof daemonPtyCwdVerdictSchema>
  onboarding_feature_setup_run: z.infer<typeof onboardingFeatureSetupRunSchema>
  onboarding_feature_setup_terminal_opened: z.infer<
    typeof onboardingFeatureSetupTerminalOpenedSchema
  >
  onboarding_feature_setup_toggled: z.infer<typeof onboardingFeatureSetupToggledSchema>
  onboarding_task_sources_snapshot: z.infer<typeof onboardingTaskSourcesSnapshotSchema>
  remote_outbound_budget_close: z.infer<typeof remoteOutboundBudgetCloseSchema>
  worktree_card_style_changed: z.infer<typeof worktreeCardStyleChangedSchema>
  worktree_cards_intro_action: z.infer<typeof worktreeCardsIntroActionSchema>
}
export type EventProps<N extends keyof EventMap> = EventMap[N]
