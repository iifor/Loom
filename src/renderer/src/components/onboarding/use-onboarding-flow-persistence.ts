import { useCallback, useRef } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

import { useAppStore } from '@/store/index'
import {
  ONBOARDING_FINAL_STEP,
  ONBOARDING_FLOW_VERSION
} from '../../../../shared/onboarding/onboarding-defaults'

import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { applyAllAgentsPermission } from '../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import type { AgentChatPermissionMode } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentSurface, StepId } from './use-onboarding-flow-types'
import { agentSurfaceSettingsUpdate } from './onboarding-flow-state'

export async function persistStep(
  stepNumber: number,
  updates: Partial<OnboardingState> = {}
): Promise<OnboardingState> {
  return window.api.onboarding.update({
    flowVersion: ONBOARDING_FLOW_VERSION,
    lastCompletedStep: Math.max(stepNumber, -1),
    ...updates
  })
}

function notifyProgressSaveFailure(): void {
  toast.error(
    translate(
      'auto.components.onboarding.use.onboarding.flow.52acfbef51',
      'Could not save progress'
    )
  )
}

function selectedAgentOrBlank(agent: TuiAgent | null): TuiAgent | 'blank' {
  return agent ?? 'blank'
}

/** Apply Yolo to chat defaults only after an explicit toggle; preserve custom modes as with agent arguments. */
export function onboardingChatPermissionSetting(
  current: AgentChatPermissionMode | undefined,
  yolo: boolean,
  chosen: boolean
): Partial<Pick<GlobalSettings, 'nativeChatPermissionMode'>> {
  return !chosen || current === 'accept-edits' || current === 'auto'
    ? {}
    : { nativeChatPermissionMode: yolo ? 'full-access' : 'ask' }
}

export function buildCompletedOnboardingNotificationSettings(
  notifications: GlobalSettings['notifications']
): GlobalSettings['notifications'] {
  return {
    ...notifications,
    enabled: true,
    agentTaskComplete: true,
    agentNeedsInput: true,
    terminalBell: true
  }
}

type CloseWithDeps = {
  onOnboardingChange: (state: OnboardingState) => void
  setError: (msg: string | null) => void
}

export function useCloseWith({ onOnboardingChange, setError }: CloseWithDeps) {
  // First close wins across completion/dismissal during persistence, preventing duplicate writes.
  const closedRef = useRef(false)
  return useCallback(
    async (outcome: 'completed' | 'dismissed'): Promise<boolean> => {
      if (closedRef.current) {
        return false
      }
      closedRef.current = true
      let nextState: OnboardingState
      try {
        nextState = await window.api.onboarding.update({
          flowVersion: ONBOARDING_FLOW_VERSION,
          closedAt: Date.now(),
          outcome,
          lastCompletedStep: outcome === 'completed' ? ONBOARDING_FINAL_STEP : -1,
          checklist: { dismissed: outcome === 'dismissed' }
        })
      } catch (err) {
        // A failed write did not close onboarding; release the latch for retry.
        closedRef.current = false
        setError(err instanceof Error ? err.message : String(err))
        notifyProgressSaveFailure()
        return false
      }
      onOnboardingChange(nextState)
      return true
    },
    [onOnboardingChange, setError]
  )
}

type PersistCurrentStepDeps = {
  currentStepId: StepId
  agentSurface: AgentSurface
  selectedAgent: TuiAgent | null
  agentInteractedRef: { current: boolean }
  yoloPermissions: boolean
  /** Whether the person flipped Yolo mode in this flow; a replay left untouched keeps chats as set. */
  yoloPermissionsChosen: { readonly current: boolean }
  theme: GlobalSettings['theme']
  settings: GlobalSettings | null
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void> | void
  onboardingChecklist: OnboardingState['checklist']
  onOnboardingChange: (state: OnboardingState) => void
  setError: (msg: string | null) => void
}

export type PersistCurrentStepResult = {
  ok: boolean
}

export function usePersistCurrentStep({
  currentStepId,
  agentSurface,
  selectedAgent,
  agentInteractedRef,
  yoloPermissions,
  yoloPermissionsChosen,
  theme,
  settings,
  updateSettings,
  onboardingChecklist,
  onOnboardingChange,
  setError
}: PersistCurrentStepDeps) {
  return useCallback(async (): Promise<PersistCurrentStepResult> => {
    if (!settings) {
      return { ok: false }
    }
    try {
      if (currentStepId === 'agent_surface') {
        // Why: the Chat UI choice saves with the default agent, so leaving mid-step changes nothing.
        return { ok: true }
      }
      if (currentStepId === 'agent' || currentStepId === 'notifications') {
        if (currentStepId === 'agent') {
          // Continue confirms the visible choice before late detection can replace it during the save.
          agentInteractedRef.current = true
        }
        const defaultTuiAgent = selectedAgentOrBlank(selectedAgent)
        await updateSettings({
          ...agentSurfaceSettingsUpdate(settings, agentSurface),
          defaultTuiAgent,
          ...(currentStepId === 'notifications'
            ? {
                notifications: buildCompletedOnboardingNotificationSettings(settings.notifications)
              }
            : {}),
          // Off adds no flag, as it always has: each agent's own settings apply.
          ...(yoloPermissionsChosen.current
            ? applyAllAgentsPermission(settings, yoloPermissions ? 'full-access' : 'own')
            : {}),
          ...onboardingChatPermissionSetting(
            settings.nativeChatPermissionMode,
            yoloPermissions,
            yoloPermissionsChosen.current
          )
        })
        const choseAgent = defaultTuiAgent !== 'blank'

        onOnboardingChange(
          await persistStep(currentStepId === 'agent' ? 1 : ONBOARDING_FINAL_STEP, {
            checklist: { ...onboardingChecklist, choseAgent }
          })
        )

        if (currentStepId === 'notifications') {
          useAppStore.getState().recordFeatureInteraction('notifications')
        }
        return { ok: true }
      }
      if (currentStepId === 'theme') {
        await updateSettings({ theme })
        onOnboardingChange(await persistStep(2))
        return { ok: true }
      }
      if (currentStepId === 'windows_terminal') {
        // Selections already persist; Continue only records page completion for resume.
        onOnboardingChange(await persistStep(4))
        return { ok: true }
      }
      if (currentStepId === 'integrations') {
        // Connections persist in their integration slices; this step only records completion.
        onOnboardingChange(await persistStep(3))
        return { ok: true }
      }
      return { ok: false }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      notifyProgressSaveFailure()
      return { ok: false }
    }
  }, [
    agentInteractedRef,
    agentSurface,
    currentStepId,
    onboardingChecklist,
    onOnboardingChange,
    selectedAgent,
    settings,
    theme,
    updateSettings,
    yoloPermissions,
    yoloPermissionsChosen,
    setError
  ])
}
