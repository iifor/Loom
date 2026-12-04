import { useState } from 'react';
import { Button, Popconfirm, Tooltip } from 'antd';
import { ArrowUpIcon, CompassIcon, FlowArrowIcon, PauseIcon, PlayIcon, QueueIcon, StopIcon } from '@phosphor-icons/react';
import { invoke } from '@tauri-apps/api/core';
import { TaskComposer } from './TaskComposer';
import { emptyDraft, hasContent, promptWithAttachments, type MessageDraft } from '../../shared/attachments';
import { inQueue, type Run, type RunControl } from './useTaskRuns';
import { proposalOpen } from './ProposalPanel';
import './run.css';

type Action = 'pause' | 'resume' | 'cancel' | 'guide' | 'queue' | 'change';

interface Props {
  directory: string;
  run: Run;
  control: RunControl;
  runs: Run[];
  refresh: () => void;
  openRun: (run: Run) => void;
  message: MessageDraft;
  updateMessage: (change: (old: MessageDraft) => MessageDraft) => void;
  onQueued: (source: string, next: string) => void;
}

export function RunControls({ directory, run, control, runs, refresh, openRun, onQueued, message, updateMessage }: Props) {
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState('');
  const active = inQueue(run) && control.phase !== 'cancelling';
  const pending = runs.filter(item => item.control?.phase === 'queued')
    .sort((a, b) => a.control!.sequence - b.control!.sequence);
  const hasMessage = hasContent(message);
  const canSend = hasMessage && !busy;
  const pauseLabel = control.paused ? '继续任务' : '暂停任务';
  const guideLabel = control.phase === 'question' ? '答复当前任务' : '引导当前任务';
  const queueBusy = runs.some(inQueue);
  const sendLabel = queueBusy ? '排队发送' : '发送下一条任务';
  // One input serves every intent: the same text can queue a task, guide the current one or ask to rework the remaining steps.
  const canChange = !control.legacy_free && control.phase === 'running' && !control.paused && !proposalOpen(run.change)
    && !run.events.some(e => e.topic === 'flow.requested')
    && run.tasks.some(t => ['ready', 'waiting', 'awaiting_approval'].includes(t.state));

  async function act(action: Action) {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      const text = action === 'queue' || action === 'guide' || action === 'change' ? (await promptWithAttachments(message)).trim() : null;
      if (action === 'change') {
        await invoke('request_change', { directory, run: run.id, request: text });
      } else if (action === 'queue') {
        const id = await invoke<string>('queue_next_task', { directory, run: run.id, request: text });
        onQueued(run.id, id);
      } else {
        await invoke('control_task', { directory, run: run.id, action, text });
      }
      if (text !== null) updateMessage(current => current === message ? emptyDraft : current);
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : '操作失败，请重试');
    } finally {
      refresh();
      setBusy(undefined);
    }
  }

  if (control.legacy_free && !active) return null;
  return <footer aria-label="任务控制" className="run-controls">
    {!control.legacy_free && pending.length > 0 && <details className="run-queue">
      <summary>队列 · {pending.length}<span>{pending[0].title}</span></summary>
      <ol>{pending.map(item => <li key={item.id}>
        <Button size="small" type="link" onClick={() => openRun(item)}>{item.title}</Button>
      </li>)}</ol>
    </details>}
    <TaskComposer label={control.legacy_free ? guideLabel : "下一条任务"} placeholder={control.legacy_free ? "补充当前任务的说明…" : queueBusy ? '输入下一条任务，回车加入队列…' : '输入下一条任务…'}
      value={message} onChange={value => updateMessage(() => value)} busy={!!busy} error={error} onSend={() => act(control.legacy_free ? 'guide' : 'queue')} autoFocus
      leading={<>
        {!control.legacy_free && active && (hasMessage || control.phase === 'question') &&
          <Button type="text" size="small" icon={<CompassIcon/>} disabled={!canSend} onClick={() => act('guide')}>{guideLabel}</Button>}
        {canChange && hasMessage && <Button type="text" size="small" icon={<FlowArrowIcon/>} disabled={!canSend}
          loading={busy === 'change'} onClick={() => act('change')}>调整剩余步骤</Button>}
      </>}>
      {control.paused && active && <Popconfirm title="结束当前任务？" description="已完成的步骤和工作区文件会保留。"
        okText="结束任务" cancelText="返回" onConfirm={() => act('cancel')}>
        <Tooltip title="结束任务"><Button type="text" danger icon={<StopIcon/>} aria-label="结束任务" disabled={!!busy}/></Tooltip>
      </Popconfirm>}
      {control.legacy_free && hasMessage && <Tooltip title={guideLabel}><Button type="primary" htmlType="submit" icon={<ArrowUpIcon weight="bold"/>}
        aria-label={guideLabel} disabled={!canSend} loading={busy === 'guide'}/></Tooltip>}
      {!control.legacy_free && (!active || hasMessage) && <Tooltip title={sendLabel}><Button type="primary"
        htmlType="submit" icon={queueBusy ? <QueueIcon weight="bold"/> : <ArrowUpIcon weight="bold"/>} aria-label={sendLabel}
        loading={busy === 'queue'} disabled={!canSend}/></Tooltip>}
      {active && (control.paused
        ? <Button type="primary" icon={<PlayIcon weight="fill"/>} aria-label={pauseLabel} title={pauseLabel} disabled={!!busy} onClick={() => act('resume')}/>
        : <Button type="text" icon={<PauseIcon/>} aria-label={pauseLabel} title={pauseLabel} disabled={!!busy} onClick={() => act('pause')}/>)}
    </TaskComposer>
  </footer>;
}
