import { useState, type ComponentType } from 'react';
import { Dropdown, Modal, type MenuProps } from 'antd';
import { CheckIcon, HandPalmIcon, ShieldCheckIcon, ShieldWarningIcon, type IconProps } from '@phosphor-icons/react';
import { agentNames } from '../../shared/agents';
import './agent.css';

export type Permission = 'ask' | 'auto' | 'full';
const levels: { id: Permission; name: string; hint: string; Icon: ComponentType<IconProps> }[] = [
  { id: 'ask', name: '每次确认', hint: '改文件、执行命令前都先问你', Icon: HandPalmIcon },
  { id: 'auto', name: '自动审批', hint: '修改和安全的命令直接执行，有风险的先问你', Icon: ShieldCheckIcon },
  { id: 'full', name: '完全访问', hint: '不再询问，可联网、读写本机任何文件', Icon: ShieldWarningIcon },
];
// Levels an Agent's ACP server has no mode for; the backend's `acp_launch` keeps the same table.
const unsupported: Record<string, Permission[]> = { antigravity: ['full'] };
const storageKey = 'ifor-workbench.permission';

// One choice for every CLI, remembered on this machine; a level the CLI lacks falls back to auto-approve.
export function usePermission(agent: string) {
  const [chosen, setChosen] = useState<Permission>(() => {
    try { const saved = localStorage.getItem(storageKey); return saved === 'ask' || saved === 'full' ? saved : 'auto'; }
    catch { return 'auto'; }
  });
  function update(next: Permission) {
    setChosen(next);
    try { localStorage.setItem(storageKey, next); }
    catch { /* The choice still applies to this window. */ }
  }
  return [unsupported[agent]?.includes(chosen) ? 'auto' : chosen, update] as const;
}

export function PermissionPicker({ agent, value, onChange, disabled }: {
  agent: string; value: Permission; onChange: (next: Permission) => void; disabled?: boolean;
}) {
  const [modal, holder] = Modal.useModal();
  const current = levels.find(level => level.id === value)!;
  async function choose(next: Permission) {
    if (next === 'full' && value !== 'full' && !await modal.confirm({
      title: '切换到完全访问？', content: 'Agent 将不再询问，可以联网、执行任何命令、读写本机任何文件。',
      okText: '切换', okButtonProps: { danger: true }, cancelText: '取消',
    })) return;
    onChange(next);
  }
  const items: MenuProps['items'] = levels.map(level => {
    const off = unsupported[agent]?.includes(level.id);
    return { key: level.id, disabled: off, icon: <level.Icon/>, extra: level.id === value && <CheckIcon/>,
      label: <span className="permission-item"><span>{level.name}</span>
        <small>{off ? (agentNames[agent] ?? agent) + ' 不支持' : level.hint}</small></span> };
  });
  return <>
    {holder}
    <Dropdown trigger={['click']} placement="topRight" disabled={disabled} classNames={{ root: 'permission-menu' }}
      menu={{ items, selectable: true, selectedKeys: [value], onClick: ({ key }) => void choose(key as Permission) }}>
      <button type="button" className="toolbar-chip" data-level={value} disabled={disabled} aria-label={'权限：' + current.name}>
        <current.Icon/><span>{current.name}</span>
      </button>
    </Dropdown>
  </>;
}
