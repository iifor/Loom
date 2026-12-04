import { createContext, useContext } from 'react';
import { Select } from 'antd';

export interface InstalledAgent { id: string; name: string; path: string; worker: boolean; session: boolean; configuredModel?: string | null }
export const AgentInventory = createContext<InstalledAgent[]>([]);
export const AgentDetection = createContext<{ loading: boolean; error: boolean; refresh: () => void }>({ loading: false, error: false, refresh: () => {} });

export function AgentPicker({ value, onChange, disabled, label, compact = false, externalLabel }: {
  value: string; onChange: (id: string) => void; disabled?: boolean; label: string; compact?: boolean;
  externalLabel?: { inputId: string; descriptionId: string };
}) {
  const options = useContext(AgentInventory).filter(agent => agent.worker)
    .map(agent => ({ value: agent.id, label: agent.name }));
  const current = options.find(item => item.value === value);
  const select = <Select id={externalLabel?.inputId} aria-label={label} aria-describedby={externalLabel?.descriptionId}
    variant={compact ? 'borderless' : undefined}
    value={value} disabled={disabled} onChange={onChange}
    options={current ? options : [...options, { value, label: value + '（未检测到）', disabled: true }]} />;
  return compact || externalLabel ? select : <label>{label} {select}</label>;
}
