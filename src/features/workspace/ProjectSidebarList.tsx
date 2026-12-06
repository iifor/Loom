import { memo, useEffect, useMemo, type ReactNode } from 'react';
import { Button, Dropdown, type MenuProps } from 'antd';
import { ChatsCircleIcon, DotsThreeIcon, TrashIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { workspaceApi, type Run, type Workspace } from '../../api';
import { onSessionChanged, onWorkspacesChanged } from '../../shared/events';
import { agentNames, inQueue, runDigest, useTaskRuns } from '../run/useTaskRuns';

export type OpenIntent =
  | { kind: 'new' }
  | { kind: 'workspaces' }
  | { kind: 'session'; id: string; title: string }
  | { kind: 'run'; id: string };

export type IndexedRun = ReturnType<typeof runDigest> & { id: string; title: string; active: boolean };
type ChatEntry = { title: string; agent: string; running: boolean };

export function sidebarEntries(workspaces: Workspace[], runs: Run[]) {
  const chatTrees = new Map(workspaces.flatMap(ws => ws.chat ? [[ws.id, { ...ws.chat, running: !!ws.running }] as const] : []));
  const worktrees = new Map(workspaces.map(ws => [ws.id, ws.chat?.title ?? ws.id.slice(0, 8)]));
  const hiddenTrees = new Set(workspaces.filter(ws => ws.conversationDeleted).map(ws => ws.id));
  // Step checkouts keep their labels for tabs and tools but are reached from their run, not the sidebar.
  for (const run of runs) for (const task of run.tasks) {
    if (task.workspace) {
      worktrees.set(task.workspace, task.key + ' · ' + task.workspace.slice(0, 8));
      hiddenTrees.add(task.workspace);
    }
  }
  const indexedRuns: IndexedRun[] = runs.map(run => ({ id: run.id, title: run.title, active: inQueue(run), ...runDigest(run) }));
  return { chatTrees, worktrees, hiddenTrees, indexedRuns };
}

export function SidebarRow({ name, action, onAction, disabled, children, items = [] }: {
  name: string; action: string; onAction: () => void; disabled?: boolean; children: ReactNode; items?: MenuProps['items'];
}) {
  return <div className="sidebar-item">{children}
    <Dropdown trigger={['click']} placement="bottomRight" autoFocus disabled={disabled} classNames={{ root: 'sidebar-item-menu' }}
      menu={{ items: [...items, { key: 'remove', label: action, icon: <TrashIcon />, danger: true, onClick: onAction }] }}>
      <Button className="sidebar-more" type="text" size="small" disabled={disabled} title="更多操作"
        aria-label={name + '的更多操作'} aria-haspopup="menu" icon={<DotsThreeIcon size={18} weight="bold" />} />
    </Dropdown>
  </div>;
}

// Task actions are available on the open project.
export const ProjectChildren = memo(function ProjectChildren({ entries, filter, current, open, removeChat, removeRun, disabled }: {
  entries: ReturnType<typeof sidebarEntries>; filter: string; current?: (key: string) => boolean;
  open: (intent: OpenIntent) => void;
  removeChat?: (id: string, title: string) => void; removeRun?: (run: IndexedRun) => void;
  disabled?: boolean;
}) {
  const matches = (name: string) => name.toLowerCase().includes(filter);
  const { chatTrees, indexedRuns } = entries;
  const chats = [...chatTrees].filter(([, chat]) => matches(chat.title));
  const runs = indexedRuns.filter(run => matches(run.title));
  const row = (key: string, name: string, action: string, remove: (() => void) | undefined, child: ReactNode) => remove
    ? <SidebarRow key={key} name={name} action={action} onAction={remove} disabled={disabled}>{child}</SidebarRow>
    : <div key={key} className="sidebar-item">{child}</div>;
  const chatRow = ([id, chat]: [string, ChatEntry]) => row(id, chat.title, '删除对话', removeChat && (() => removeChat(id, chat.title)),
    <button className="nav-line task-row" title={chat.title} aria-current={current?.('session/' + id) ? 'page' : undefined}
      onClick={() => open({ kind: 'session', id, title: chat.title })}>
      {chat.running ? <span className="state-dot" data-state="running" /> : <ChatsCircleIcon />}
      <span className="task-row-text"><span>{chat.title}</span>
        <small>{(agentNames[chat.agent] ?? chat.agent) + (chat.running ? ' · 回复中' : ' · 对话')}</small></span></button>);
  return <div className="repo-children">
    {chats.map(chatRow)}
    {runs.map(run => row(run.id, run.title, '删除任务', removeRun && (() => removeRun(run)),
      <button className="nav-line task-row" data-attention={run.attention} title={run.title + ' · ' + run.line}
        aria-current={current?.('run/' + run.id) ? 'page' : undefined}
        onClick={() => open({ kind: 'run', id: run.id })}><span className="state-dot" data-state={run.state} />
        <span className="task-row-text"><span>{run.title}</span><small>{run.line}</small></span></button>))}
    {!chats.length && !runs.length && <small>{filter ? '没有匹配任务' : '暂无任务'}</small>}
  </div>;
});

// A project that is expanded but not open reads its own lists; picking an item there switches to it.
export const OtherProjectChildren = memo(function OtherProjectChildren({ root, filter, open }: {
  root: string; filter: string; open: (intent: OpenIntent) => void;
}) {
  const queries = useQueryClient();
  const project = useQuery({ queryKey: ['project-workspaces', root], queryFn: () => workspaceApi.inspect(root) });
  useEffect(() => {
    const invalidate = () => void queries.invalidateQueries({ queryKey: ['project-workspaces', root] });
    const offSession = onSessionChanged(invalidate);
    const offWs = onWorkspacesChanged(invalidate);
    return () => { offSession(); offWs(); };
  }, [queries, root]);
  const { runs, error } = useTaskRuns(root);
  const entries = useMemo(() => sidebarEntries(project.data?.workspaces ?? [], runs), [project.data, runs]);
  if (project.isPending) return <div className="repo-children"><small>正在读取…</small></div>;
  if (project.isError || error) return <div className="repo-children"><small>{error || '无法读取该项目'}</small></div>;
  return <ProjectChildren entries={entries} filter={filter} open={open} />;
});
