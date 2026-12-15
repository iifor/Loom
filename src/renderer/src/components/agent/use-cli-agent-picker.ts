import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { NewTabAgentMenuModel } from './launch-menu/new-tab-agent-menu-model'

export function useCliAgentPicker(catalog: AgentPickerEntry[], local: boolean) {
  const detection = useDetectedAgents(local ? null : undefined)
  const entries = local
    ? catalog.filter(({ agent }) => detection.detectedIds?.includes(agent))
    : catalog
  const model: NewTabAgentMenuModel =
    local && detection.detectedIds === null && !detection.detectionFailed
      ? { state: 'loading', placeholderCount: 2 }
      : {
          state: 'settled',
          rows: entries.flatMap((entry) => entry.rows),
          detection: local
            ? detection
            : {
                ...detection,
                isLoading: false,
                detectedIds: entries.map((entry) => entry.agent)
              }
        }
  return { entries, model }
}
