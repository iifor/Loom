import { useRef, useState } from 'react';
import { Alert, Button, Modal, Spin } from 'antd';
import { ArrowLeftIcon, FolderOpenIcon, GitBranchIcon } from '@phosphor-icons/react';
import { DynamicFlowStart, FlowStart, TaskModeSwitch, type TaskMode } from '../run/FreeTaskPanel';
import { SessionPanel } from '../session/SessionPanel';
import { emptyDraft, type MessageDraft } from '../../shared/attachments';
import { RunCard } from '../run/RunCard';
import { RunPanel } from '../run/RunPanel';
import { RunControls } from '../run/RunControls';
import { TemplatePanel } from '../template/TemplatePanel';
import { inQueue, useTaskRuns } from '../run/useTaskRuns';
import type { Workspace } from './Workspaces';
import './shell.css';

interface Props {
  visible: boolean;
  directory: string;
  workspace: Workspace;
  draft: MessageDraft;
  setDraft: (value: MessageDraft) => void;
  sent: (value: MessageDraft) => void;
  flowDraft: MessageDraft;
  updateFlowDraft: (change: (previous: MessageDraft) => MessageDraft) => void;
  session: (id: string) => void;
  openFiles: () => void;
  review: (id: string, step: string) => void;
  onDirty: (dirty: boolean) => void;
}

export function WorkspaceConversation({directory, workspace, visible, draft, setDraft, sent, flowDraft, updateFlowDraft, session, openFiles, review, onDirty}: Props) {
  // The mode only picks the input. Messages and flow runs share one timeline either way.
  const preference = 'ifor-workbench.workspace-mode/' + workspace.id;
  const [chosen, setChosen] = useState<TaskMode>(() => {
    const saved = localStorage.getItem(preference);
    return saved === 'subscription' || saved === 'dynamic' ? saved : 'free';
  });
  const [chatting, setChatting] = useState(false);
  const [selectedAgent,setSelectedAgent] = useState<string>();
  const hasWorktree = workspace.path !== directory;
  const {runs, error, refresh} = useTaskRuns(visible && hasWorktree ? workspace.path : undefined);
  const [following, setFollowing] = useState<string[]>([]);
  const [starting,setStarting] = useState(false);
  const [editing,setEditing] = useState(false);
  const editorDirty = useRef(false);
  const [modal,holder] = Modal.useModal();
  // Once a task has started its mode is fixed: a conversation stays a conversation, a flow stays a flow.
  const hasDynamicRun = runs.some(r => r.tasks.some(t => t.step_kind && t.step_kind !== 'agent'));
  const fixed: TaskMode | undefined = workspace.chat || chatting ? 'free' : runs.length ? (hasDynamicRun ? 'dynamic' : 'subscription') : undefined;
  const mode = fixed ?? chosen;
  const selected = following.map(id => runs.find(run => run.id === id));
  const current = selected.find(run => run && inQueue(run)) ?? selected.at(-1);
  const entries = runs.map(run => ({key: 'run/' + run.id, at: run.created_at,
    node: <RunCard run={run} onOpen={() => setFollowing([run.id])}/>}));

  async function closeEditor() {
    if (!editorDirty.current || await modal.confirm({title:'放弃本次流程编辑？',okText:'放弃',cancelText:'继续编辑'})) setEditing(false);
  }
  const modeSwitch = !fixed && <TaskModeSwitch mode={mode} disabled={starting} onChange={next => {setChosen(next); localStorage.setItem(preference,next);}}/>;
  const flowInput = mode === 'dynamic'
    ? <DynamicFlowStart directory={workspace.path} queued={runs.some(inQueue)} busy={starting} setBusy={setStarting}
        value={flowDraft} onChange={value=>updateFlowDraft(()=>value)} onCreated={refresh}
        onSent={value=>updateFlowDraft(old=>old===value?emptyDraft:old)} leading={modeSwitch}/>
    : <FlowStart directory={workspace.path} queued={runs.some(inQueue)} busy={starting} setBusy={setStarting}
        value={flowDraft} onChange={value=>updateFlowDraft(()=>value)} onCreated={refresh}
        onSent={value=>updateFlowDraft(old=>old===value?emptyDraft:old)} editFlow={()=>setEditing(true)} leading={modeSwitch}/>;
  return <section className="workspace-conversation">
    {holder}
    {current ? <>
      <div className="workspace-mode-bar">
        <Button type="text" icon={<ArrowLeftIcon/>} onClick={() => setFollowing([])}>返回对话</Button>
      </div>
      <RunPanel directory={workspace.path} run={current} refresh={refresh} session={session} review={review}>
        {current.control && <RunControls directory={workspace.path} run={current} control={current.control} runs={runs}
          refresh={refresh} openRun={run=>setFollowing([run.id])} message={flowDraft} updateMessage={updateFlowDraft}
          onQueued={(source,next)=>setFollowing(ids=>[...(ids.includes(source) ? ids : [source]),next])}/>}
      </RunPanel>
    </> : following.length ? <Spin aria-label="正在读取任务进度"/> : <>
      {error && <Alert type="warning" title={error} action={<Button onClick={refresh}>重试</Button>}/>}
      <SessionPanel visible={visible} directory={directory} workspace={workspace.id} chat={workspace.chat} selected={selectedAgent}
        setSelected={setSelectedAgent} draft={draft} setDraft={setDraft} sent={sent}
        entries={entries} leading={<>{modeSwitch}<button type="button" className="toolbar-chip worktree-path" onClick={openFiles}
          aria-label={'打开工作目录：' + workspace.path} title={workspace.path}>
          {hasWorktree ? <GitBranchIcon size={16} aria-hidden="true"/> : <FolderOpenIcon size={16} aria-hidden="true"/>}
          {hasWorktree ? <span>{workspace.id.slice(0, 8)}</span> : <span className="worktree-location"><bdi>{workspace.path}</bdi></span>}
        </button></>} input={mode !== 'free' ? flowInput : undefined} onHistory={setChatting}/>
    </>}
    <Modal open={editing} destroyOnHidden footer={null} width="var(--pc-reading-width)" aria-label="编辑工作区流程" onCancel={closeEditor}>
      <TemplatePanel onDirty={dirty=>{editorDirty.current=dirty;onDirty(dirty);}} onSaved={()=>setEditing(false)}/>
    </Modal>
  </section>;
}
