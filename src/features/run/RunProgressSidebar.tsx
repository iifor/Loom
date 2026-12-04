import { Button, Spin, Tooltip } from 'antd';
import { ArrowUUpLeftIcon, CheckCircleIcon, ClockCounterClockwiseIcon, ClockIcon, CpuIcon, HandPalmIcon, HourglassIcon, MinusCircleIcon, PlayCircleIcon, XCircleIcon } from '@phosphor-icons/react';
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg';
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg';
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg';
import { agentNames, states, type Run } from './useTaskRuns';

const logos: Record<string, string> = {claude, codex, antigravity};
const statusIcons: Record<string, typeof ClockIcon> = {
  succeeded:CheckCircleIcon, failed:XCircleIcon, cancelled:MinusCircleIcon, returned:ArrowUUpLeftIcon,
  superseded:ClockCounterClockwiseIcon, awaiting_approval:HandPalmIcon, ready:PlayCircleIcon, waiting:HourglassIcon,
};

interface Props {
  run: Run;
  selected?: string;
  onSelect: (key: string) => void;
}

export function RunProgressSidebar({run, selected, onSelect}: Props) {
  // A return allocates downstream attempts together. Show each repeat when it becomes actionable.
  const visible = run.tasks.filter(t => !(t.original_step && t.state === 'waiting'));
  visible.sort((a,b) => (a.dispatch_order ?? Number.MAX_SAFE_INTEGER) - (b.dispatch_order ?? Number.MAX_SAFE_INTEGER));
  const rows = run.tasks.length
    ? visible.map(t => ({key:t.key, agent:t.agent, state:t.state, label:t.state === 'returned' && t.result?.startsWith('打回「')
      ? t.result.split('\n',1)[0] : states[t.state] ?? t.state}))
    : (run.planned_steps ?? []).map(key => ({key, agent:run.planned_agents?.[key] ?? '', state:run.control?.phase === 'cancelled' ? 'cancelled' : 'waiting', label:run.control?.phase === 'cancelled' ? '已取消' : '待执行'}));
  if (!rows.length) return null;
  return <aside className="run-progress-side" aria-label="流程进度">
    <ol className="run-progress-list">{rows.map((row, index) => {
      const Icon = statusIcons[row.state] ?? ClockIcon;
      const label = [row.key, agentNames[row.agent] ?? row.agent, row.label].filter(Boolean).join(' · ');
      return <li key={row.key}>
        <Tooltip placement="left" trigger={['hover','focus']} title={label}>
          <Button type="text" className="run-progress-item" aria-label={`第 ${index + 1} 步，${label}`}
            aria-pressed={row.key === selected} onClick={()=>onSelect(row.key)}>
            <span className="run-progress-brand" aria-hidden="true">
              {logos[row.agent] ? <img src={logos[row.agent]} alt=""/> : <CpuIcon size={20}/>}
              <span className="run-progress-number">{index + 1}</span>
            </span>
            <span className="run-progress-caption" data-state={row.state}>
              {row.state === 'running' ? <Spin size="small"/> : <Icon size={14} weight="bold" aria-hidden="true"/>}
              <span>{row.key}</span>
            </span>
          </Button>
        </Tooltip>
      </li>;
    })}</ol>
  </aside>;
}
