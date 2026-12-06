import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Alert } from 'antd';
import { CliComposer } from '../run/FreeTaskPanel';
import { hasContent, promptWithAttachments, type MessageDraft } from '../../shared/attachments';
import { SettingsContext } from '../settings/useWorkbenchSettings';
import { ipcErrorMessage, sessionApi, type Workspace } from '../../api';
import { onSessionChanged } from '../../shared/events';
import './session.css';
import { AgentMark } from '../agent/AgentMark';
import { Markdown } from '../../shared/Markdown';
import { useTuning } from '../agent/TuningPicker';
import { usePermission } from '../agent/PermissionPicker';
import { AgentProcess, PermissionCard, type LiveTurn, type Step, type TokenUsage } from './AgentProcess';

// `at` is Unix seconds, the same clock as a run's `created_at`; a reply also carries how it came about.
interface Message { role: 'user' | 'assistant'; text: string; at: number; steps?: Step[]; elapsedMs?: number; log?: string; usage?: TokenUsage }
interface View { messages: Message[]; running: boolean; agent?:string | null; error?: string; live?: LiveTurn }
export interface TimelineEntry { key: string; at: number; node: ReactNode }

function Timeline({ workspace, messages, agent, entries }: { workspace: string; messages: Message[]; agent: string; entries: TimelineEntry[] }) {
  // Array.prototype.sort is stable, so a message and a card from the same second keep the message first.
  const items = [
    ...messages.map((m, i) => ({ key: 'message/' + i, at: m.at, node: m.role === 'user'
      ? <div className="message-user" aria-label="你">{m.text}</div>
      : <div className="message-agent"><AgentMark agent={agent}/>
        {(m.steps?.length || m.elapsedMs != null) && <AgentProcess workspace={workspace} steps={m.steps ?? []} elapsedMs={m.elapsedMs} log={m.log} usage={m.usage}/>}
        {m.text && <Markdown className="message-text" text={m.text}/>}
      </div> })),
    ...entries,
  ].sort((a, b) => a.at - b.at);
  return items.map(item => <div key={item.key} className="timeline-item">{item.node}</div>);
}

export function SessionPanel({ directory, workspace, visible, chat, draft, setDraft, sent, selected, setSelected, entries = [], leading, input, onHistory }: {
  visible: boolean; directory: string; workspace: string; chat?:Workspace['chat']; draft:MessageDraft; setDraft:(draft:MessageDraft)=>void; sent:(draft:MessageDraft)=>void;
  selected?:string; setSelected:(id:string)=>void;
  // Extra items placed among the messages by time, controls under the input, and an input that replaces the chat composer.
  entries?: TimelineEntry[]; leading?: ReactNode; input?: ReactNode;
  // Tells the workspace once the conversation has messages, which fixes how its task runs.
  onHistory?: (started: boolean) => void;
}) {
  const [view, setView] = useState<View>({ messages: [], running: false });
  const settings = useContext(SettingsContext);
  const bound = view.agent ?? chat?.agent;
  const worker = bound ?? selected ?? settings?.value?.defaultWorker ?? 'codex';
  const [tuning, setTuning] = useTuning(worker);
  const [permission, setPermission] = usePermission(worker);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [version, refresh] = useState(0);

  useEffect(() => {
    if (!visible) { setLoaded(false); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      clearTimeout(timer);
      try {
        const next = await sessionApi.view<View>(workspace);
        if (active) {
          setView(next);
          setLoaded(true);
          setReadError('');
          // Backend events notify start/permission/completion; keep a 1s fallback while streaming.
          if (next.running) timer = setTimeout(poll, 1000);
        }
      } catch {
        if (active) {
          setReadError('无法读取会话');
          timer = setTimeout(poll, 2000);
        }
      }
    }
    void poll();
    const stopEvents = onSessionChanged(payload => {
      if (payload.workspace === workspace) void poll();
    });
    return () => { active = false; clearTimeout(timer); stopEvents(); };
  }, [workspace, version, visible]);

  const started = view.messages.length > 0;
  useEffect(() => { if (loaded) onHistory?.(started); }, [loaded, started, onHistory]);

  useLayoutEffect(() => {
    if (visible && follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [view.messages.length, entries.length, view.running, view.error, view.live?.steps.length, view.live?.permission, visible]);

  async function act(cancel: boolean) {
    if (pending || !loaded || (!cancel && (view.running || !hasContent(draft)))) return;
    setPending(true);
    setError('');
    try {
      if (cancel) await sessionApi.cancelTurn(workspace);
      else {
        const prompt = await promptWithAttachments(draft);
        await sessionApi.sendTurn({ directory, workspace, prompt, worker, model: tuning.model ?? null, effort: tuning.effort ?? null, permission });
        follow.current = true;
        sent(draft);
        setView(v => ({ ...v, running: true, agent:worker }));
      }
    } catch (reason) { setError(ipcErrorMessage(reason, '会话操作失败')); }
    finally { refresh(n => n + 1); setPending(false); }
  }

  return <section className="session-pane"><div className="session-log" ref={log} onScroll={({ currentTarget: pane }) => {
      follow.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 32;
    }}>
    <Timeline workspace={workspace} messages={view.messages} agent={worker} entries={entries} />
    {view.running && (view.live
      ? <div className="message-agent" role="status"><AgentMark agent={worker} pulse/>
        <AgentProcess workspace={workspace} steps={view.live.steps} live={view.live}/>
        {view.live.permission && <PermissionCard workspace={workspace} ask={view.live.permission} onAnswered={() => refresh(n => n + 1)}/>}
      </div>
      : <p role="status" className="agent-typing"><AgentMark agent={worker} pulse/>正在回复</p>)}
    {view.error && <Alert type="warning" title={view.error}/>}
    </div>
    {input ?? <CliComposer worker={worker} selectWorker={bound ? undefined : setSelected} running={view.running} onStop={()=>act(true)}
      tuning={tuning} leading={leading} permission={permission} onPermission={setPermission}
      onTuning={(agent, next) => { setTuning(next, agent); if (agent !== worker && !bound) setSelected(agent); }}
      ready={loaded && !readError} value={draft} onChange={setDraft} busy={pending} error={error || readError} onSend={() => act(false)}/>}
  </section>;
}
