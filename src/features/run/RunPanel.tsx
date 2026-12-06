import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Flex, Popconfirm, Progress } from 'antd';
import { GitDiffIcon, PulseIcon } from '@phosphor-icons/react';
import { ipcErrorMessage, runApi } from '../../api';
import { ProposalPanel, proposalOpen } from './ProposalPanel';
import { HumanGatePanel } from './HumanGatePanel';
import { RunProgressSidebar } from './RunProgressSidebar';
import { AgentMark } from '../agent/AgentMark';
import { Markdown } from '../../shared/Markdown';
import { RunTrace } from './RunTrace';
import { inQueue, isHumanWaiting, runState, states, type Run, type Task } from './useTaskRuns';
import './run.css';

interface ProgressProps {
  directory: string;
  run: Run;
  refresh: () => void;
  review: (id: string, step: string) => void;
  session: (id: string) => void;
}

export function RunPanel({children, ...progress}: ProgressProps & {children?: ReactNode}) {
  return <section className="run-pane" aria-label="当前任务">
    <RunProgress key={progress.run.id} {...progress}/>
    {children}
  </section>;
}

function RunProgress({directory, run, refresh, review, session}: ProgressProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [focus, setFocus] = useState<string>();
  const detail = useRef<HTMLDivElement>(null);
  const notified = useRef<Set<string>>(new Set());
  const [tracing, setTracing] = useState(false);
  const current = run.tasks.filter(t => t.state !== 'superseded' && t.state !== 'returned');
  const waitingHuman = current.find(isHumanWaiting);
  const priority = ['running','failed','awaiting_approval','ready'].find(state => current.some(t => t.state === state));
  const currentStep = waitingHuman
    ?? current.find(t => t.state === priority)
    ?? [...current].reverse().find(t => t.result) ?? current[0];
  const selected = run.tasks.find(t => t.key === focus) ?? currentStep;
  const selectedKey = selected?.key ?? (run.planned_steps?.includes(focus ?? '') ? focus : run.planned_steps?.[0]);

  useEffect(() => {
    if (!waitingHuman) return;
    const token = `${run.id}:${waitingHuman.key}`;
    if (notified.current.has(token)) return;
    notified.current.add(token);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(`待人工接管：${waitingHuman.key}`, { body: run.title });
    }
  }, [run.id, run.title, waitingHuman]);

  function inspect(key: string | undefined) {
    setFocus(key);
    requestAnimationFrame(() => detail.current?.scrollIntoView({block:'start'}));
  }
  const open = proposalOpen(run.change);
  const complete = current.filter(task => task.state === 'succeeded').length;
  const state = runState(run);
  const subscribed = run.events.some(e => e.topic === 'flow.requested');
  const canDispatch = !run.control || (run.control.phase==='running' && !run.control.paused);
  async function gate(key:string,allow:boolean){
    setBusy(key);setError('');
    try{await runApi.decideStep(directory,run.id,key,allow);refresh();}
    catch(e){setError(ipcErrorMessage(e,'步骤确认失败'));}finally{setBusy('');}
  }
  function renderStep(task: Task) {
    const files = run.delivery_files?.[task.key] ?? [];
    const humanWaiting = canDispatch && isHumanWaiting(task);
    return <section className="run-step-detail" aria-label={'步骤详情：' + task.key}>
      <header>
        <h2>{task.key}</h2>
        {(!task.step_kind || task.step_kind === 'agent') && <AgentMark agent={task.agent}/>}
        <span className="step-state">{humanWaiting ? '待人工接管' : (states[task.state] ?? task.state)}</span>
      </header>
      <div className="step-content"><p>{task.prompt}</p>
        {task.needs.length > 0 && <div className="context-line">依赖 {task.needs.join('、')}</div>}
        {files.length > 0 && <div className="run-deliveries"><span>交付清单</span>{files.map(file=><code key={file}>{file}</code>)}</div>}
        {task.result && <Markdown className="step-result" text={task.result}/>}
        {humanWaiting && <HumanGatePanel key={task.key} directory={directory} run={run} task={task} refresh={refresh} review={review}/>}
        <Flex gap="small" wrap>
          {canDispatch && !humanWaiting && task.state==='awaiting_approval' && !open && <>
            <Button type="primary" loading={busy===task.key} onClick={()=>gate(task.key,true)}>放行此步骤</Button>
            <Popconfirm title="拒绝此步骤，并取消依赖它的后续步骤？" onConfirm={()=>gate(task.key,false)}><Button disabled={!!busy}>拒绝</Button></Popconfirm>
          </>}
          {task.workspace && <>
            <Button icon={<GitDiffIcon/>} onClick={() => review(task.workspace!, task.key)}>查看改动</Button>
            <Button type="text" onClick={() => session(task.workspace!)}>打开工作区会话</Button>
          </>}
        </Flex>
      </div>
    </section>;
  }
  return <div className="run-progress-layout">
    <div className="run-scroll"><div className="reading-pane">
        <h1>{run.title}</h1>
        <div className="run-summary" aria-live="polite"><span className="state-dot" data-state={state}/>{states[state]}
          {current.length>0 && <span>{complete} / {current.length} 步已完成</span>}
          {current.length>0 && <Progress percent={100 * complete / current.length} showInfo={false} size="small" style={{width:72}}/>}
          <Button className="run-trace-open" type="text" size="small" icon={<PulseIcon/>} onClick={() => setTracing(true)}>追踪</Button>
        </div>
        <RunTrace run={run.id} live={inQueue(run)} open={tracing} onClose={() => setTracing(false)}/>
        {run.control?.detail && <Alert type={run.control.phase === 'question' ? 'info' : 'warning'} title={run.control.detail} showIcon/>}
        {run.control?.guidance && <details className="run-guidance"><summary>已提交的引导</summary><p>{run.control.guidance}</p></details>}
        {error && <Alert type="warning" showIcon title={error} />}
        {subscribed ? <details className="task-step"><summary>订阅消息与交接文档（{run.events.length}）</summary>
          <ol>{run.events.map(event => <li key={event.topic}><code>{event.topic}</code>{(event.artifacts?.length ? event.artifacts : event.artifact ? [event.artifact] : []).map(path=><div key={path}>{path}</div>)}</li>)}</ol>
        </details> : canDispatch && <ProposalPanel directory={directory} run={run.id} change={run.change}
          remaining={run.tasks.filter(t => ['ready','waiting','awaiting_approval'].includes(t.state))} refresh={refresh} ask={!run.control} />}
        <div ref={detail}>
        {focus && focus !== currentStep?.key && currentStep && <Button type="link" size="small" onClick={()=>inspect(undefined)}>回到当前步骤</Button>}
        {selected ? renderStep(selected) : selectedKey && <div className="run-step-detail"><h2>{selectedKey}</h2>
          <span className="context-line">{run.control?.phase === 'cancelled' ? '已取消' : '待执行'}</span></div>}
        </div>
      </div>
    </div>
    <RunProgressSidebar run={run} selected={selectedKey} onSelect={inspect}/>
  </div>;
}
