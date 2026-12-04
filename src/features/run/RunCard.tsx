import { Steps } from 'antd';
import { CaretRightIcon, FlowArrowIcon } from '@phosphor-icons/react';
import { agentNames, runDigest, states, stepStatus, type Run } from './useTaskRuns';
import './run.css';

// A run as it appears inside a conversation: a small copy of the flow, enough to see progress and whether it needs the user.
export function RunCard({ run, onOpen }: { run: Run; onOpen: () => void }) {
  const digest = runDigest(run);
  const steps = run.tasks.filter(t => t.state !== 'returned' && t.state !== 'superseded');
  const rounds = run.tasks.length - steps.length;
  return <article className="run-card" data-attention={digest.attention} aria-label={'流程：' + run.title}>
    <header>
      <FlowArrowIcon aria-hidden="true"/>
      <button type="button" className="run-card-open" title={run.title} onClick={onOpen}>{run.title}</button>
      <span className="run-card-line"><span className="state-dot" data-state={digest.state}/>{digest.line}</span>
      <CaretRightIcon className="run-card-caret" aria-hidden="true"/>
    </header>
    {steps.length > 0 && <Steps className="run-card-steps" type="dot" size="small" aria-label="步骤"
      current={Math.max(0, steps.findIndex(task => task.state !== 'succeeded'))}
      items={steps.map(task => ({key:task.key, status:stepStatus(task.state),
        title:<span title={task.key + ' · ' + (agentNames[task.agent] ?? task.agent) + ' · ' + (states[task.state] ?? task.state)}>{task.key}</span>}))}/>}
    {rounds > 0 && <small className="run-card-rounds">含 {rounds} 个历史轮次</small>}
  </article>;
}
