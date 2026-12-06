import { ArrowUpIcon, CaretDownIcon, CaretRightIcon, FlowArrowIcon, PencilSimpleIcon, QueueIcon, StopIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { AgentDetection, AgentInventory } from '../agent/AgentPicker';
import { TuningPicker, effortNames, savedTuning, useTuning, type Tuning } from '../agent/TuningPicker';
import { PermissionPicker, usePermission, type Permission } from '../agent/PermissionPicker';
import { defaultFlowKey, type DefaultFlow } from '../template/TemplatePanel';
import { useQuery } from '@tanstack/react-query';
import { SettingsContext } from '../settings/useWorkbenchSettings';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Button, Checkbox, Dropdown, Select, Tooltip } from 'antd';
import { TaskComposer } from './TaskComposer';
import { emptyDraft, hasContent, promptWithAttachments, type MessageDraft } from '../../shared/attachments';
import { invoke } from '@tauri-apps/api/core';

import type { Workspace } from '../workspace/Workspaces';
import './run.css';
import { agentNames } from './useTaskRuns';

export type TaskMode = 'free' | 'subscription' | 'dynamic';
export interface TaskDraft { mode: TaskMode; request: MessageDraft; worker: string; independentWorktree: boolean }

const modeNames: Record<TaskMode, string> = {free:'直接对话', subscription:'固定流程', dynamic:'动态团队'};
export function TaskModeSwitch({mode, onChange, disabled}: {mode:TaskMode; onChange:(mode:TaskMode)=>void; disabled?:boolean}) {
  return <Dropdown trigger={['click']} disabled={disabled} menu={{selectable:true, selectedKeys:[mode],
    items:(['free','dynamic','subscription'] as const).map(key => ({key, label:modeNames[key]})), onClick:({key}) => onChange(key as TaskMode)}}>
    <button type="button" className="toolbar-chip" disabled={disabled} aria-label={'任务模式：' + modeNames[mode]}>
      <span>{modeNames[mode]}</span><CaretDownIcon size={12} aria-hidden="true"/>
    </button>
  </Dropdown>;
}

interface ComposerProps {
  value:MessageDraft; onChange:(draft:MessageDraft)=>void; busy:boolean; error:string; onSend:()=>void; autoFocus?:boolean;
}
// `selectWorker` is absent once a conversation is bound to its CLI; the model and effort can still change per message.
// `onTuning` names the CLI too: choosing a model under another provider also switches to it.
export function CliComposer({worker, selectWorker, tuning, onTuning, permission, onPermission, running, onStop, ready=true, leading, ...composer}: ComposerProps & {
  worker:string; selectWorker?:(id:string)=>void; tuning:Tuning; onTuning:(agent:string, tuning:Tuning)=>void;
  permission:Permission; onPermission:(next:Permission)=>void;
  running?:boolean; onStop?:()=>void; ready?:boolean; leading?:ReactNode;
}) {
  const inventory = useContext(AgentInventory);
  const name = inventory.find(agent=>agent.id===worker)?.name ?? (agentNames[worker] ?? worker);
  const label = selectWorker ? '开始对话' : '发送';
  return <TaskComposer {...composer} label={`发给 ${name} 的消息`} placeholder={selectWorker ? '描述任务或提出问题' : `继续与 ${name} 对话…`}
    leading={leading} settings={<>
      <PermissionPicker agent={worker} value={permission} onChange={onPermission} disabled={composer.busy || !ready}/>
      <TuningPicker agent={worker} locked={!selectWorker} tuning={tuning}
        tuningOf={agent => agent === worker ? tuning : savedTuning(agent)} onChange={onTuning}
        disabled={composer.busy || !ready}/>
    </>}>
    {running ? <Button type="primary" icon={<StopIcon weight="fill"/>} aria-label="停止回复" title="停止回复"
      htmlType="button" onClick={onStop} loading={composer.busy}/>
      : <Button type="primary" icon={<ArrowUpIcon weight="bold"/>} aria-label={label} title={label} htmlType="submit"
        disabled={!ready || !hasContent(composer.value)} loading={composer.busy}/>}
  </TaskComposer>;
}

export function FlowStart({directory, queued, value, onChange, onCreated, onSent, busy, setBusy, editFlow, leading}: {
  directory:string; queued:boolean; value:MessageDraft; onChange:(value:MessageDraft)=>void; onCreated:(id:string)=>void; onSent:(value:MessageDraft)=>void;
  busy:boolean; setBusy:(value:boolean)=>void; editFlow?:()=>void; leading?:ReactNode;
}) {
  const agents = useContext(AgentInventory);
  const detection = useContext(AgentDetection);
  // Saving in the flow editor refreshes this preview through the shared query.
  const flow = useQuery({queryKey:defaultFlowKey, queryFn:() => invoke<DefaultFlow>('load_default_flow')});
  const defaultTemplate = flow.data?.template;
  const [error,setError] = useState('');
  const label = queued ? '加入任务队列' : '启动流程';
  async function submit() {
    if (busy || !hasContent(value)) return;
    setBusy(true); setError('');
    try {
      const request = await promptWithAttachments(value);
      const id = await invoke<string>('enqueue_task',{directory,request,worker:null,subscription:true});
      onSent(value); onCreated(id);
    } catch (e) {setError(typeof e==='string'?e:'任务入队失败');}
    finally {setBusy(false);}
  }
  return <div className="task-form flow-start-form">
    <section className="task-template" aria-label={defaultTemplate?.name ?? '流程步骤预览'}>
      <span className="task-template-symbol" title={defaultTemplate?.name}><FlowArrowIcon aria-hidden="true"/></span>
      {defaultTemplate?.steps.length ? <ol className="task-template-steps" aria-label="流程步骤">
        {defaultTemplate.steps.map((step, index) => {
          const agent = agents.find(item=>item.id === step.agent);
          const missing = !agent && !detection.loading && !detection.error;
          const agentName = agent?.name ?? agentNames[step.agent] ?? step.agent;
          const model = step.model || agent?.configuredModel || 'CLI 默认模型';
          const details = [agentName + (missing ? '（未检测到）' : ''), model,
            step.effort && (effortNames[step.effort] ?? step.effort)].filter(Boolean).join(' · ');
          return <li key={step.key}>
            {index > 0 && (step.needs?.includes(defaultTemplate.steps[index-1].key)
              ? <CaretRightIcon className="task-step-separator" aria-hidden="true"/>
              : <span className="task-step-separator" aria-hidden="true">·</span>)}
            <Tooltip title={details} trigger={['hover','focus']}>
              <span className="task-step-label" tabIndex={0} aria-label={step.key+'，'+details}>
                {step.key}<small>{model}</small>
                {missing && <WarningCircleIcon className="task-step-warning" aria-hidden="true"/>}
              </span>
            </Tooltip>
          </li>;
        })}
      </ol> : <span className="task-flow-placeholder">{defaultTemplate?.name ?? '默认流程'}</span>}
      {editFlow && <Tooltip title="编辑流程" trigger={['hover', 'focus']}>
        <Button type="text" size="small" aria-label="编辑流程" icon={<PencilSimpleIcon aria-hidden="true"/>} disabled={busy} onClick={editFlow}/>
      </Tooltip>}
    </section>
    <TaskComposer label="任务需求" placeholder="描述需求和验收条件…" value={value} onChange={onChange} busy={busy}
      error={error || (flow.isError ? String(flow.error) : '')} onSend={submit} leading={leading}>
      <Button type="primary" icon={queued ? <QueueIcon weight="bold"/> : <ArrowUpIcon weight="bold"/>} htmlType="submit"
        title={label} aria-label={label} loading={busy} disabled={!hasContent(value)}/>
    </TaskComposer>
  </div>;
}

interface DynamicFlowStep {
  key: string;
  kind: 'agent' | 'command' | 'human' | 'expand';
  agent?: string;
  subflow?: DynamicFlowStep[];
}

interface SavedDynamicFlow {
  id: string;
  builtIn: boolean;
  yaml: string;
  spec: {
    version: number;
    name: string;
    description?: string;
    steps: DynamicFlowStep[];
  };
}

const kindLabels: Record<DynamicFlowStep['kind'], string> = {
  agent: 'Agent',
  command: '命令',
  human: '人工',
  expand: '子任务展开',
};

export function DynamicFlowStart({directory, queued, value, onChange, onCreated, onSent, busy, setBusy, leading}: {
  directory:string; queued:boolean; value:MessageDraft; onChange:(value:MessageDraft)=>void; onCreated:(id:string)=>void; onSent:(value:MessageDraft)=>void;
  busy:boolean; setBusy:(value:boolean)=>void; leading?:ReactNode;
}) {
  const flows = useQuery({
    queryKey: ['dynamic-flows'],
    queryFn: () => invoke<SavedDynamicFlow[]>('list_dynamic_flows'),
  });
  const [selectedId, setSelectedId] = useState('dynamic_team');
  const [error, setError] = useState('');
  const list = flows.data ?? [];
  const activeFlow = list.find(item => item.id === selectedId) ?? list[0];
  const label = queued ? '加入任务队列' : '启动动态流程';

  async function submit() {
    if (busy || !hasContent(value)) return;
    setBusy(true); setError('');
    try {
      const request = await promptWithAttachments(value);
      const id = await invoke<string>('enqueue_dynamic_flow', {
        directory,
        request,
        flow: activeFlow?.spec ?? null,
      });
      onSent(value); onCreated(id);
    } catch (e) { setError(typeof e === 'string' ? e : '动态流程入队失败'); }
    finally { setBusy(false); }
  }

  return <div className="task-form flow-start-form">
    <section className="task-template" aria-label={activeFlow?.spec.name ?? '动态团队流程预览'}>
      <span className="task-template-symbol" title={activeFlow?.spec.name}><FlowArrowIcon aria-hidden="true"/></span>
      {list.length > 1 && <Select aria-label="选择动态流程" size="small" variant="borderless" className="dynamic-flow-select"
        value={activeFlow?.id} disabled={busy} popupMatchSelectWidth={false}
        options={list.map(item => ({value:item.id, label:item.spec.name}))} onChange={setSelectedId}/>}
      {activeFlow?.spec.steps.length ? <ol className="task-template-steps" aria-label="动态流程步骤">
        {activeFlow.spec.steps.map((step, index) => {
          const subtitle = step.kind === 'expand' && step.subflow?.length
            ? step.subflow.map(s => s.agent ? (agentNames[s.agent] ?? s.agent) : s.key).join('→')
            : step.agent ? (agentNames[step.agent] ?? step.agent) : kindLabels[step.kind];
          return <li key={step.key}>
            {index > 0 && <CaretRightIcon className="task-step-separator" aria-hidden="true"/>}
            <span className="task-step-label">{step.key}<small>{subtitle}</small></span>
          </li>;
        })}
      </ol> : <span className="task-flow-placeholder">{activeFlow?.spec.name ?? '动态团队流程'}</span>}
    </section>
    <TaskComposer label="任务需求" placeholder="描述业务目标与约束，大脑将先拆解子任务清单供你确认…" value={value} onChange={onChange} busy={busy}
      error={error || (flows.isError ? String(flows.error) : '')} onSend={submit} leading={leading}>
      <Button type="primary" icon={queued ? <QueueIcon weight="bold"/> : <ArrowUpIcon weight="bold"/>} htmlType="submit"
        title={label} aria-label={label} loading={busy} disabled={!hasContent(value)}/>
    </TaskComposer>
  </div>;
}

function useNewChat(directory: string, value: MessageDraft, onChange: (draft: MessageDraft) => void, onChat: (chat: Workspace) => void, initialDraft?: TaskDraft) {
  const settings = useContext(SettingsContext);
  const [override,setWorker] = useState(initialDraft?.worker);
  const [independentWorktree, setIndependentWorktree] = useState(initialDraft?.independentWorktree ?? true);
  const worker = override ?? settings?.value?.defaultWorker ?? 'codex';
  const [tuning,setTuning] = useTuning(worker);
  const [permission,setPermission] = usePermission(worker);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function startChat() {
    if (busy || !hasContent(value)) return;
    setBusy(true); setError('');
    try {
      const prompt = await promptWithAttachments(value);
      onChat(await invoke<Workspace>('new_free_chat',{directory,prompt,worker,independentWorktree,model:tuning.model ?? null,effort:tuning.effort ?? null,permission}));
      onChange(emptyDraft); setWorker(undefined); setIndependentWorktree(true);
    } catch (e) {setError(typeof e==='string'?e:'无法启动对话');}
    finally {setBusy(false);}
  }
  const onTuning = (agent: string, next: Tuning) => { setTuning(next, agent); if (agent !== worker) setWorker(agent); };
  return {independentWorktree, setIndependentWorktree, value, onChange, busy, error, onSend:startChat, worker, selectWorker:setWorker, tuning, onTuning, permission, onPermission:setPermission};
}

export function FreeTaskPanel({directory, projects, initialDraft, switchingProject, chooseProject, editFlow, queued, onCreated, onChat, onDirty}: {
  projects:{value:string; label:string}[]; initialDraft?:TaskDraft; switchingProject:boolean;
  chooseProject?:(path:string | undefined, draft:TaskDraft)=>void; editFlow:()=>void;
  directory:string; queued:boolean; onCreated:(id:string)=>void; onChat:(chat:Workspace)=>void; onDirty:(dirty:boolean)=>void;
}) {
  const [mode,setMode] = useState<TaskMode>(initialDraft?.mode ?? 'free');
  const [request,setRequest] = useState(initialDraft?.request ?? emptyDraft);
  const [startingFlow,setStartingFlow] = useState(false);
  const {independentWorktree, setIndependentWorktree, ...chat} = useNewChat(directory, request, setRequest, onChat, initialDraft);
  const busy = chat.busy || startingFlow;
  const locked = busy || switchingProject;
  useEffect(() => {
    onDirty(!!request.text || !!request.images.length || !!request.files.length || busy);
    return () => onDirty(false);
  },[request,busy,onDirty]);
  const leading = <>
    <TaskModeSwitch mode={mode} onChange={setMode} disabled={locked}/>
    {chooseProject && <Select aria-label="所属项目" title={directory} variant="borderless" size="small" placement="topLeft"
      className="draft-project" value={directory} disabled={locked} popupMatchSelectWidth={false}
      classNames={{popup:{root:'task-project-menu'}}} options={[...projects, {value:'',label:'添加本地项目…'}]}
      optionRender={({label,value}) => <>{label}{value && <small title={String(value)}>{value}</small>}</>}
      onChange={path => chooseProject(path || undefined, {mode, request, worker:chat.worker, independentWorktree})}/>}
    {mode === 'free' && <Tooltip title={independentWorktree ? '从当前提交创建工作区，不包含未提交的改动' : '直接在当前项目目录中工作，包含未提交的改动'}>
      <Checkbox className="worktree-choice" checked={independentWorktree} disabled={locked}
        onChange={event => setIndependentWorktree(event.target.checked)}>Worktree</Checkbox>
    </Tooltip>}
  </>;
  const clearSent = (sent: MessageDraft) => setRequest(current => current === sent ? emptyDraft : current);
  return <div className="task-form draft-form">
    {mode === 'free'
      ? <CliComposer {...chat} busy={locked} leading={leading} autoFocus/>
      : mode === 'dynamic'
        ? <DynamicFlowStart directory={directory} queued={queued} value={request} onChange={setRequest}
            busy={locked} setBusy={setStartingFlow} onCreated={onCreated} leading={leading} onSent={clearSent}/>
        : <FlowStart directory={directory} queued={queued} value={request} onChange={setRequest} editFlow={editFlow}
            busy={locked} setBusy={setStartingFlow} onCreated={onCreated} leading={leading} onSent={clearSent}/>}
  </div>;
}
