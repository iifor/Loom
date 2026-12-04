import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Alert, Button, Collapse, Dropdown, Input, Modal, Spin, Tabs, Tooltip, type InputRef, type MenuProps } from 'antd';
import { ArrowClockwiseIcon, ArrowUpRightIcon, CaretRightIcon, ChatsCircleIcon, CpuIcon, DotsThreeIcon, FolderOpenIcon, FolderPlusIcon, ListBulletsIcon, FilesIcon, FlowArrowIcon, GearSixIcon, GitBranchIcon, MagnifyingGlassIcon, NotePencilIcon, PaletteIcon, PlusIcon, SidebarSimpleIcon, SquareSplitHorizontalIcon, StackIcon, TerminalWindowIcon, TrashIcon, TreeStructureIcon, XIcon } from '@phosphor-icons/react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { loadPanel } from '../../shared/loadPanel';
import { FreeTaskPanel, type TaskDraft } from '../run/FreeTaskPanel';
import { emptyDraft, type MessageDraft } from '../../shared/attachments';
import { agentNames, inQueue, runDigest, useTaskRuns, type Run } from '../run/useTaskRuns';
import { palettes } from '../../theme/palettes';
import { paletteIds, useWorkbenchTheme } from '../../theme/WorkbenchTheme';
import './shell.css';

const DiffPanel = loadPanel(() => import('./DiffPanel').then(m => m.DiffPanel));
const RunPanel = loadPanel(() => import('../run/RunPanel').then(m => m.RunPanel));
const RunControls = loadPanel(() => import('../run/RunControls').then(m => m.RunControls));
const SettingsPanel = loadPanel(() => import('../settings/SettingsPanel').then(m => m.SettingsPanel));
const WorkspaceConversation = loadPanel(() => import('./WorkspaceConversation').then(m => m.WorkspaceConversation));
const DeliverablePanel = loadPanel(() => import('../deliverable/DeliverablePanel').then(m=>m.DeliverablePanel));
const InstructionPanel = loadPanel(() => import('../instruction/InstructionPanel').then(m => m.InstructionPanel));
const TemplatePanel = loadPanel(() => import('../template/TemplatePanel').then(m => m.TemplatePanel));
const FilesPanel = loadPanel(() => import('./FilesPanel').then(m => m.default));
const TerminalPanel = loadPanel(() => import('./TerminalPanel').then(m => m.default));

export interface Workspace { id: string; path: string; chat?: { agent:string; title:string } | null; conversationDeleted?: boolean; running?: boolean }
interface Project { root: string; workspaces: Workspace[] }
// What to show once a project opens: a carried-over task draft, or an item picked from that project in the sidebar.
type OpenIntent = { kind: 'new' } | { kind: 'workspaces' } | { kind: 'session'; id: string; title: string } | { kind: 'run'; id: string };
type OpenProject = Project & { initialTaskDraft?: TaskDraft; initialOpen?: OpenIntent };
type Tool = 'terminal' | 'files';
const toolNames: Record<Tool,string> = {terminal:'终端',files:'文件'};
const toolIcons = {terminal:TerminalWindowIcon, files:FolderOpenIcon};
const toolPanels = {terminal:TerminalPanel, files:FilesPanel};
const toolOrder: Tool[] = ['files', 'terminal'];
type Tab = {kind:'tool'; tool:Tool; workspace?:string; id:string; title:string} | { kind: 'session'; id: string; title: string } | {kind: 'settings' | 'flows' | 'instructions' | 'deliverables'; id: 'settings' | 'flows' | 'instructions' | 'deliverables'; title: string};
const projectsKey = 'ifor-workbench.projects';
interface ProjectList { roots: string[]; selected?: string }
function readProjects(): ProjectList {
  if (!isTauri()) return {roots:[]};
  try {
    const saved = JSON.parse(localStorage.getItem(projectsKey) ?? 'null');
    if (Array.isArray(saved?.roots)) {
      const roots = [...new Set<string>(saved.roots.filter((root:unknown) => typeof root === 'string' && root.length > 0))];
      return {roots, selected:roots.includes(saved.selected) ? saved.selected : roots[0]};
    }
  } catch { /* Unreadable storage starts with no projects. */ }
  return {roots:[]};
}
const compactNavigation = '(max-width: 760px)';
const inspect = (directory: string) => invoke<Project>('project_workspaces', { directory });
const tabKey = (tab: Tab) => tab.kind + '/' + tab.id;
function tabIcon(tab: Tab) {
  const Icon = tab.kind === 'tool' ? toolIcons[tab.tool]
    : {session:ChatsCircleIcon,flows:FlowArrowIcon,instructions:ListBulletsIcon,deliverables:FilesIcon,settings:GearSixIcon}[tab.kind];
  return <Icon/>;
}
const nameOf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) || path;

type IndexedRun = ReturnType<typeof runDigest> & { id: string; title: string; active: boolean };
type ChatEntry = { title: string; agent: string; running: boolean };
function sidebarEntries(workspaces: Workspace[], runs: Run[]) {
  const chatTrees = new Map(workspaces.flatMap(ws => ws.chat ? [[ws.id, {...ws.chat, running: !!ws.running}] as const] : []));
  const worktrees = new Map(workspaces.map(ws => [ws.id, ws.chat?.title ?? ws.id.slice(0, 8)]));
  const hiddenTrees = new Set(workspaces.filter(ws => ws.conversationDeleted).map(ws => ws.id));
  // Step checkouts keep their labels for tabs and tools but are reached from their run, not the sidebar.
  for (const run of runs) for (const task of run.tasks) {
    if (task.workspace) {
      worktrees.set(task.workspace, task.key + ' · ' + task.workspace.slice(0, 8));
      hiddenTrees.add(task.workspace);
    }
  }
  const indexedRuns: IndexedRun[] = runs.map(run => ({id:run.id, title:run.title, active:inQueue(run), ...runDigest(run)}));
  return {chatTrees, worktrees, hiddenTrees, indexedRuns};
}

// Task actions are available on the open project.
function ProjectChildren({entries, filter, current, open, removeChat, removeRun, disabled}: {
  entries: ReturnType<typeof sidebarEntries>; filter: string; current?: (key: string) => boolean;
  open: (intent: OpenIntent) => void;
  removeChat?: (id: string, title: string) => void; removeRun?: (run: IndexedRun) => void;
  disabled?: boolean;
}) {
  const matches = (name: string) => name.toLowerCase().includes(filter);
  const {chatTrees, indexedRuns} = entries;
  const chats = [...chatTrees].filter(([, chat]) => matches(chat.title));
  const runs = indexedRuns.filter(run => matches(run.title));
  const row = (key: string, name: string, action: string, remove: (() => void) | undefined, child: ReactNode) => remove
    ? <SidebarRow key={key} name={name} action={action} onAction={remove} disabled={disabled}>{child}</SidebarRow>
    : <div key={key} className="sidebar-item">{child}</div>;
  const chatRow = ([id, chat]: [string, ChatEntry]) => row(id, chat.title, '删除对话', removeChat && (() => removeChat(id, chat.title)),
    <button className="nav-line task-row" title={chat.title} aria-current={current?.('session/' + id) ? 'page' : undefined}
      onClick={() => open({kind:'session', id, title:chat.title})}>
      {chat.running ? <span className="state-dot" data-state="running"/> : <ChatsCircleIcon/>}
      <span className="task-row-text"><span>{chat.title}</span>
        <small>{(agentNames[chat.agent] ?? chat.agent) + (chat.running ? ' · 回复中' : ' · 对话')}</small></span></button>);
  return <div className="repo-children">
    {chats.map(chatRow)}
    {runs.map(run => row(run.id, run.title, '删除任务', removeRun && (() => removeRun(run)),
      <button className="nav-line task-row" data-attention={run.attention} title={run.title + ' · ' + run.line}
        aria-current={current?.('run/' + run.id) ? 'page' : undefined}
        onClick={() => open({kind:'run', id:run.id})}><span className="state-dot" data-state={run.state}/>
        <span className="task-row-text"><span>{run.title}</span><small>{run.line}</small></span></button>))}
    {!chats.length && !runs.length && <small>{filter ? '没有匹配任务' : '暂无任务'}</small>}
  </div>;
}

// A project that is expanded but not open reads its own lists; picking an item there switches to it.
function OtherProjectChildren({root, filter, open}: {root: string; filter: string; open: (intent: OpenIntent) => void}) {
  const project = useQuery({queryKey:['project-workspaces', root], queryFn:() => inspect(root), refetchInterval:5000});
  const {runs, error} = useTaskRuns(root);
  const entries = useMemo(() => sidebarEntries(project.data?.workspaces ?? [], runs), [project.data, runs]);
  if (project.isPending) return <div className="repo-children"><small>正在读取…</small></div>;
  if (project.isError || error) return <div className="repo-children"><small>{error || '无法读取该项目'}</small></div>;
  return <ProjectChildren entries={entries} filter={filter} open={open}/>;
}

function SidebarRow({name, action, onAction, disabled, children, items = []}: {
  name: string; action: string; onAction: () => void; disabled?: boolean; children: ReactNode; items?:MenuProps['items'];
}) {
  return <div className="sidebar-item">{children}
    <Dropdown trigger={['click']} placement="bottomRight" autoFocus disabled={disabled} classNames={{root:'sidebar-item-menu'}}
      menu={{items:[...items, {key:'remove',label:action,icon:<TrashIcon/>,danger:true,onClick:onAction}]}}>
      <Button className="sidebar-more" type="text" size="small" disabled={disabled} title="更多操作"
        aria-label={name + '的更多操作'} aria-haspopup="menu" icon={<DotsThreeIcon size={18} weight="bold"/>}/>
    </Dropdown>
  </div>;
}

export function Workspaces() {
  const [project, setProject] = useState<OpenProject>();
  const [list, setList] = useState<ProjectList>(readProjects);
  const [busy, setBusy] = useState(true);
  const opening = useRef(false);
  const [error, setError] = useState('');
  // Kept above the desk so switching projects does not collapse the others.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(list.selected ? [list.selected] : []));
  const toggle = (root: string, open?: boolean) => setExpanded(current => {
    const next = new Set(current);
    if (open ?? !next.has(root)) next.add(root); else next.delete(root);
    return next;
  });
  function remember(next: ProjectList) {
    setList(next);
    try { localStorage.setItem(projectsKey, JSON.stringify(next)); }
    catch { setError('项目已打开，但无法保存项目列表。'); }
  }
  useEffect(() => {
    let active = true;
    async function restore() {
      const paths = list.selected ? [list.selected, ...list.roots.filter(root => root !== list.selected)] : list.roots;
      for (const path of paths) {
        try {
          const next = await inspect(path);
          if (!active) return;
          const roots = [...new Set(list.roots.map(root => root === path ? next.root : root))];
          remember({roots, selected:next.root});
          setProject(next);
          toggle(next.root, true);
          break;
        } catch {
          if (!active) return;
          setError('已保存的仓库无法打开：' + path);
        }
      }
      if (active) setBusy(false);
    }
    void restore();
    return () => { active = false; };
  }, []);
  async function choose(path: string | undefined, canSwitch: () => Promise<boolean>, taskDraft?: TaskDraft, initialOpen?: OpenIntent) {
    if (busy || opening.current) return;
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      const dir = path ?? await open({ directory:true, multiple:false, title:'添加本地 Git 仓库' });
      if (!dir) return;
      const next = await inspect(dir);
      if (next.root === project?.root) return next.root;
      const roots = [...new Set([...list.roots.map(root => root === dir ? next.root : root), next.root])];
      const switching = await canSwitch();
      remember({roots, selected:switching ? next.root : project?.root});
      if (switching) {
        setProject({...next, initialTaskDraft:taskDraft, initialOpen});
        toggle(next.root, true);
        return next.root;
      }
    } catch (reason) { setError(typeof reason === 'string' ? reason : '无法打开仓库'); }
    finally { opening.current = false; setBusy(false); }
  }
  async function removeProject(root: string) {
    if (opening.current || busy) return;
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      const roots = list.roots.filter(path => path !== root);
      let next = project;
      if (!next || next.root === root) {
        next = undefined;
        for (const path of roots) {
          try { next = await inspect(path); break; }
          catch { /* Keep unavailable repositories in the list for a later retry. */ }
        }
      }
      const saved = {roots, selected:next?.root};
      localStorage.setItem(projectsKey, JSON.stringify(saved));
      setList(saved);
      if (project?.root === root || !project) setProject(next);
      if (!next && roots.length) setError('其余项目暂时无法打开，可在侧栏重试。');
    } catch { setError('无法保存项目列表，项目仍在侧栏中。'); }
    finally { opening.current = false; setBusy(false); }
  }
  return <Desk key={project?.root ?? ''} project={project} setProject={setProject} expanded={expanded} toggle={toggle}
    roots={list.roots} busy={busy} choose={choose} removeProject={removeProject} error={error}/>;
}

const sidebarWidthKey = 'ifor-workbench.sidebar-width';
const minSidebarWidth = 180;
const sidebarWidthLimit = 480;
const maxSidebarWidth = () => Math.min(sidebarWidthLimit, Math.floor(window.innerWidth / 2));

function SidebarDivider() {
  const handle = useRef<HTMLDivElement>(null);
  const dragOffset = useRef(0);
  const [width, setWidth] = useState(0);

  // Resize the grid directly so dragging does not rerender the task tree and open editors.
  function applyWidth(value: number | null) {
    const shell = handle.current?.closest<HTMLElement>('.desktop');
    if (value === null) shell?.style.removeProperty('--sidebar-user-width');
    else shell?.style.setProperty('--sidebar-user-width', value + 'px');
  }
  function saveWidth(value: number | null) {
    applyWidth(value);
    try {
      if (value === null) localStorage.removeItem(sidebarWidthKey);
      else localStorage.setItem(sidebarWidthKey, String(value));
    } catch { /* The current window still keeps the chosen width. */ }
  }
  useLayoutEffect(() => {
    try {
      const saved = Number(localStorage.getItem(sidebarWidthKey));
      if (Number.isFinite(saved) && saved >= minSidebarWidth && saved <= sidebarWidthLimit) applyWidth(saved);
    } catch { /* Use the responsive default when storage is unavailable. */ }
    const sidebar = handle.current!.parentElement!;
    const measure = () => setWidth(Math.round(sidebar.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sidebar);
    return () => observer.disconnect();
  }, []);
  const clamp = (value: number) => Math.min(maxSidebarWidth(), Math.max(minSidebarWidth, Math.round(value)));
  return <div ref={handle} className="sidebar-divider" role="separator" tabIndex={0} aria-label="调整侧栏宽度"
    aria-controls="workbench-sidebar" aria-orientation="vertical" aria-valuemin={minSidebarWidth}
    aria-valuemax={maxSidebarWidth()} aria-valuenow={width} aria-valuetext={width + ' 像素'}
    title="拖动调整侧栏宽度，双击恢复默认"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const rect = event.currentTarget.parentElement!.getBoundingClientRect();
      dragOffset.current = event.clientX - rect.width;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) applyWidth(clamp(event.clientX - dragOffset.current));
    }}
    onPointerUp={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      saveWidth(clamp(event.clientX - dragOffset.current));
      event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      saveWidth(clamp(event.currentTarget.parentElement!.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? -8 : 8)));
    }}
    onDoubleClick={() => saveWidth(null)}/>;
}

function DocumentArea({ split, children }: { split?: 'columns' | 'rows'; children: ReactNode }) {
  const [ratio, setRatio] = useState(50);
  const surface = useRef<HTMLElement>(null);
  const bounds = useRef<DOMRect | null>(null);
  const clamp = (value: number) => Math.min(80, Math.max(20, Math.round(value)));
  return <main ref={surface} className="document-area" aria-label="工作画布" data-split={split}
    style={{ '--pane-a': ratio + 'fr', '--pane-b': (100 - ratio) + 'fr' } as CSSProperties}>
    {split && <div className="pane-divider" role="separator" tabIndex={0} aria-label="调整窗格尺寸"
      aria-valuenow={ratio} aria-valuemin={20} aria-valuemax={80} aria-orientation={split === 'columns' ? 'vertical' : 'horizontal'}
      onPointerDown={event => {
        event.preventDefault();
        bounds.current = surface.current!.getBoundingClientRect();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const rect = bounds.current;
        if (!rect || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const position = split === 'columns' ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
        setRatio(clamp(position * 100));
      }}
      onLostPointerCapture={() => { bounds.current = null; }}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        setRatio(value => clamp(value + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -5 : 5)));
      }}
      onDoubleClick={() => setRatio(50)} />}
    {children}
  </main>;
}

function Desk({project, setProject, expanded, toggle, roots, busy, choose, removeProject, error}: {
  project?: OpenProject; setProject: React.Dispatch<React.SetStateAction<OpenProject | undefined>>;
  expanded: Set<string>; toggle: (root: string, open?: boolean) => void;
  roots: string[]; busy: boolean; removeProject: (root:string) => Promise<void>; error: string;
  choose: (path:string | undefined, canSwitch:()=>Promise<boolean>, taskDraft?:TaskDraft, initialOpen?:OpenIntent) => Promise<string | undefined>;
}) {
  const appearance = useWorkbenchTheme();
  const queryClient = useQueryClient();
  const directory = project?.root;
  const {runs, error: listError, refresh} = useTaskRuns(directory);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState('new');
  const [projectTask, setProjectTask] = useState(project?.initialOpen?.kind === 'new');
  const [conversation, setConversation] = useState<string[]>([]);
  const turns = conversation.map(id => runs.find(run => run.id === id)).filter((run): run is Run => !!run);
  const currentRun = turns.find(inQueue) ?? turns.at(-1);
  const taskTabTitle = currentRun?.title ?? (conversation.length ? '任务进度' : directory ? '新任务' : 'Loom');
  const [toolWorkspace, setToolWorkspace] = useState('');
  const [secondary,setSecondary]=useState<string>();
  const [direction,setDirection]=useState<'columns'|'rows'>('columns');
  const dirtyTabs = useRef(new Set<string>());
  const [drafts,setDrafts] = useState<Record<string,MessageDraft>>({});
  function updateDraft(id:string, change:(old:MessageDraft)=>MessageDraft) {
    setDrafts(current => {
      const next = {...current}, value = change(current[id] ?? emptyDraft);
      if (value.text || value.images.length || value.files.length) next[id] = value;
      else delete next[id];
      return next;
    });
  }
  const [modal, modalHolder] = Modal.useModal();
  const setDirty = useCallback((key:string, dirty:boolean) => {
    if(dirty) dirtyTabs.current.add(key); else dirtyTabs.current.delete(key);
  },[]);
  const [collapsed, setCollapsed] = useState(() => window.matchMedia(compactNavigation).matches);
  useEffect(() => {
    const media = window.matchMedia(compactNavigation);
    const resize = () => setCollapsed(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const [search, setSearch] = useState('');
  const [workspaceManager, setWorkspaceManager] = useState(false);
  const [creating, setCreating] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [review, setReview] = useState<{workspace: string; step: string}>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const terminalMenu = useRef<HTMLButtonElement>(null);
  const input = useRef<InputRef>(null);
  const filter = search.trim().toLowerCase();
  const name = directory ? nameOf(directory) : '';
  const entries = useMemo(() => sidebarEntries(project?.workspaces ?? [], runs), [project?.workspaces, runs]);
  const {worktrees} = entries;
  const independentTrees = project?.workspaces.filter(ws => !entries.hiddenTrees.has(ws.id) && !ws.chat) ?? [];
  const needsMe = entries.indexedRuns.filter(run => run.attention).length;
  const rootLabel = name + ' · 主仓库';
  const toolLocation = toolWorkspace ? worktrees.get(toolWorkspace) ?? toolWorkspace : rootLabel;
  function select(key: string, tab = tabs.find(t => tabKey(t) === key)) {
    if (key === secondary) setSecondary(active);
    if (tab?.kind === 'session') setToolWorkspace(project?.workspaces.find(ws => ws.id === tab.id)?.path === directory ? '' : tab.id);
    if (tab?.kind === 'tool') setToolWorkspace(tab.workspace ?? '');
    setActive(key);
    if (window.matchMedia(compactNavigation).matches) setCollapsed(true);
    setReview(undefined);
  }
  function chooseProject(path?: string, taskDraft?: TaskDraft, initialOpen?: OpenIntent) {
    return choose(path, async () => {
      const discardsEdits = [...dirtyTabs.current].some(key => key !== 'new' || !taskDraft) || Object.keys(drafts).length > 0;
      if (!discardsEdits) return true;
      return await modal.confirm({title:taskDraft ? '切换项目将放弃其他未保存的编辑，继续？' : '切换项目将放弃未保存的编辑，继续？',
        okText:'切换项目',cancelText:'继续编辑'});
    }, taskDraft, initialOpen);
  }
  function refreshProjectTasks(root: string) {
    if (root === directory) {
      refresh();
      return;
    }
    void queryClient.invalidateQueries({queryKey:['project-workspaces', root], exact:true});
    void queryClient.invalidateQueries({queryKey:['task-runs', root], exact:true});
  }
  function openDraft(fromProject: boolean) {
    setProjectTask(fromProject);
    setConversation([]);
    select('new');
  }
  function openItem(intent: OpenIntent) {
    if (intent.kind === 'new') openDraft(true);
    else if (intent.kind === 'workspaces') setWorkspaceManager(true);
    else if (intent.kind === 'run') showRun(intent.id);
    else openTree(intent.id, intent.title);
  }
  // A project opened from another project's sidebar item lands on that item.
  useEffect(() => {
    if (project?.initialOpen) openItem(project.initialOpen);
  }, []);
  // Switching projects remounts the desk on its new-task page; the current project just returns to it.
  async function composeTask(root: string) {
    if (root !== directory) { await chooseProject(root, undefined, {kind:'new'}); return; }
    openDraft(true);
  }
  function confirmRemoveProject(root: string) {
    const hasDrafts = root === directory && (dirtyTabs.current.size > 0 || Object.keys(drafts).length > 0);
    modal.confirm({title:'移除项目「' + nameOf(root) + '」？',
      content:<div className="confirm-detail"><code>{root}</code>
        <span>仅从列表移除，仓库文件、工作区和对话都会保留。{hasDrafts && '当前项目未保存的编辑将被放弃。'}</span></div>,
      okText:'移除项目',cancelText:'取消',okButtonProps:{danger:true},onOk:() => removeProject(root)});
  }
  function openTab(tab: Tab) {
    const key = tabKey(tab);
    setTabs(current => current.some(t => tabKey(t) === key) ? current : [...current, tab]);
    select(key, tab);
  }
  // A reply ends in the backend without telling the shell, so re-read workspaces until none is replying.
  const replying = !!project?.workspaces.some(ws => ws.running);
  useEffect(() => {
    if (!directory || !replying) return;
    let active = true;
    const timer = setTimeout(() => {
      inspect(directory).then(result => {
        if (!active) return;
        const latest = new Map(result.workspaces.map(ws => [ws.id, ws]));
        setProject(current => current?.root === directory ? {...current,
          workspaces: current.workspaces.map(ws => {
            const next = latest.get(ws.id);
            return next ? {...ws, chat: next.chat, running: next.running, conversationDeleted: next.conversationDeleted} : ws;
          })} : current);
      }).catch(() => {});
    }, 2000);
    return () => { active = false; clearTimeout(timer); };
  }, [directory, replying, project?.workspaces]);
  function openFlows() { openTab({kind:'flows', id:'flows', title:'流程编排'}); }
  function openCreatedChat(ws: Workspace) {
    setProject(current => current && current.root === directory ? {...current, workspaces:[ws, ...current.workspaces]} : current);
    openTab({kind:'session', id:ws.id, title:ws.chat!.title});
    if (ws.path === directory) setToolWorkspace('');
  }
  function openTree(id: string, title?: string) {
    openTab({kind:'session',id,title:worktrees.get(id) || title || id.slice(0,8)});
    if (directory && !project?.workspaces.some(ws=>ws.id===id)) {
      inspect(directory).then(result=>{
        setProject(current=>current?.root === directory ? {...current,workspaces:[...current.workspaces,...result.workspaces.filter(ws=>!current.workspaces.some(old=>old.id===ws.id))]} : current);
        if (!result.workspaces.some(ws=>ws.id===id)) setWorkspaceError('找不到该工作区');
      }).catch(()=>setWorkspaceError('无法读取工作区，请重新打开'));
    }
  }
  function closeTab(key: string) {
    const index = tabs.findIndex(tab => tabKey(tab) === key);
    if (index < 0) return;
    const closing = tabs[index];
    if (closing.kind === 'session') { updateDraft(closing.id, ()=>emptyDraft); updateDraft('flow/' + closing.id, ()=>emptyDraft); }
    dirtyTabs.current.delete(key);
    const next = tabs.filter(tab => tabKey(tab) !== key);
    setTabs(current => current.filter(tab => tabKey(tab) !== key));
    if (secondary===key) setSecondary(undefined);
    if (active===key) {
      if (secondary) {setActive(secondary);setSecondary(undefined);}
      else setActive(next.length ? tabKey(next[Math.max(0,index-1)]) : 'new');
      setReview(undefined);
    }
  }
  async function close(key: string) {
    const tab = tabs.find(item => tabKey(item) === key);
    const hasDraft = tab?.kind === 'session' && (drafts[tab.id] || drafts['flow/' + tab.id]);
    if ((dirtyTabs.current.has(key) || hasDraft) && !await modal.confirm({title:'关闭并放弃未保存的修改？',okText:'放弃修改',cancelText:'继续编辑'})) return;
    closeTab(key);
  }
  function confirmDeleteConversation(id: string, label: string) {
    const key = 'session/' + id;
    const hasDraft = dirtyTabs.current.has(key) || drafts[id] || drafts['flow/' + id];
    modal.confirm({title:'删除对话「' + label + '」？',
      content:'将永久清除工作台保存的这段 CLI 对话，并移除侧栏条目。工作区文件和流程记录都会保留。' + (hasDraft ? '此对话中未保存的编辑将被放弃。' : ''),
      okText:'删除对话',cancelText:'取消',okButtonProps:{danger:true},onOk:async () => {
        setWorkspaceError('');
        try {
          const deleted = await invoke<Workspace>('delete_workspace_conversation', {directory, workspace:id});
          setProject(current => current && current.root === directory ? {...current,
            workspaces:[...current.workspaces.filter(ws => ws.id !== id), ...(deleted.path === directory ? [] : [deleted])]} : current);
          closeTab(key);
          if (review?.workspace === id) setReview(undefined);
        } catch (reason) { setWorkspaceError(typeof reason === 'string' ? reason : '无法删除对话，请重试。'); }
      }});
  }
  function confirmDeleteRun(run: {id: string; title: string; active: boolean}) {
    modal.confirm({title:'删除任务「' + run.title + '」？',
      content:(run.active ? '任务会先结束，再' : '') + '从侧栏移除。工作区文件和运行记录仍保留在本机。',
      okText:'删除任务',cancelText:'取消',okButtonProps:{danger:true},onOk:async () => {
        setWorkspaceError('');
        try {
          await invoke('delete_task_run', {directory, run:run.id});
          if (conversation.includes(run.id)) setConversation([]);
          refresh();
        } catch (reason) { setWorkspaceError(typeof reason === 'string' ? reason : '无法删除任务，请重试。'); }
      }});
  }
  async function createTree() {
    if (!project || creating) return;
    setCreating(true);
    setWorkspaceError('');
    try {
      const ws = await invoke<Workspace>('new_workspace', { directory });
      setProject(current => current?.root === project.root ? {...current, workspaces: [...current.workspaces, ws]} : current);
      setWorkspaceManager(false);
      openTab({kind:'session', id:ws.id, title:ws.id.slice(0,8)});
    } catch (e) { setWorkspaceError(typeof e === 'string' ? e : '创建工作区失败'); }
    finally { setCreating(false); }
  }
  function showRun(id: string) {
    if (id !== currentRun?.id) {
      setConversation(ids => ids.includes(id) ? ids.slice(ids.indexOf(id)) : [id]);
    }
    select('new');
  }
  function created(id: string) {
    refresh();
    showRun(id);
  }
  function followQueued(source: string, next: string) {
    setConversation(ids => ids.includes(source) && !ids.includes(next) ? [...ids, next] : ids);
  }
  function closeReview() { setReview(undefined); returnFocus.current?.focus(); }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.key !== 'Escape' && !e.metaKey && !e.ctrlKey) return;
      if (document.querySelector('.ant-modal-wrap:not([style*="display: none"])')) return;
      if (e.key === 'Escape' && review) { e.preventDefault(); closeReview(); return; }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key === ',') { e.preventDefault(); openTab({kind:'settings', id:'settings', title:'设置'}); }
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); setCollapsed(false); requestAnimationFrame(() => input.current?.focus()); }
      if (e.key.toLowerCase() === 'b') { e.preventDefault(); setCollapsed(value => !value); }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [review,active,secondary,tabs]);
  const currentTab = tabs.find(tab => tabKey(tab) === active);
  function openTool(tool:Tool, inSplit=false, scope=toolWorkspace) {
    if (!directory) return;
    const workspace = scope || undefined;
    const tab:Tab={kind:'tool',tool,workspace,id:crypto.randomUUID(),title:toolNames[tool]+' · '+(workspace ? workspace.slice(0,8) : name)};
    if (inSplit) {setTabs(all=>[...all,tab]);setSecondary(tabKey(tab));setReview(undefined);}
    else openTab(tab);
  }
  const message = workspaceError || error || listError;
  const runDraftKey = 'run/' + conversation[0];
  const runPage = directory && currentRun && <RunPanel key={conversation[0]} directory={directory}
    run={currentRun} refresh={refresh} session={openTree} review={(workspace, step) => {
      returnFocus.current = document.activeElement as HTMLElement;
      setReview({workspace, step});
    }}>
    {currentRun.control && <RunControls directory={directory} run={currentRun} control={currentRun.control}
      runs={runs} refresh={refresh} openRun={r => showRun(r.id)} onQueued={followQueued}
      message={drafts[runDraftKey] ?? emptyDraft} updateMessage={change => updateDraft(runDraftKey, change)}/>}
  </RunPanel>;
  const draft = directory ? <section className="draft-pane" hidden={conversation.length > 0}>
    <FreeTaskPanel directory={directory} projects={roots.map(root => ({value:root,label:nameOf(root)}))}
      initialDraft={project.initialTaskDraft} switchingProject={busy} chooseProject={projectTask ? undefined : chooseProject} editFlow={openFlows}
      queued={runs.some(inQueue)} onDirty={dirty => setDirty('new',dirty)} onCreated={created} onChat={openCreatedChat}/>
  </section> : <section className="welcome">
    <div className="welcome-inner">
      <GitBranchIcon className="welcome-symbol" size={32} aria-hidden="true"/>
      <h1>{isTauri() ? '打开本地仓库' : '编排工作流'}</h1>
      <p>{isTauri() ? '选择 Git 仓库，开始编排 Agent 任务。' : '在这里编辑流程步骤和依赖关系，在桌面应用中连接 Git 仓库并运行任务。'}</p>
      {isTauri() ? <Button type="primary" size="middle" icon={<FolderOpenIcon/>} loading={busy} onClick={() => chooseProject()}>选择仓库</Button>
        : <Button type="primary" size="middle" icon={<FlowArrowIcon/>} onClick={openFlows}>编辑流程</Button>}
      <div className="welcome-links">
        {isTauri() && <button onClick={openFlows}>
          <FlowArrowIcon aria-hidden="true"/><span>编辑流程</span><ArrowUpRightIcon aria-hidden="true"/>
        </button>}
        <button onClick={() => openTab({kind:'settings', id:'settings', title:'设置'})}>
          <CpuIcon aria-hidden="true"/><span>查看本机 Agent</span><ArrowUpRightIcon aria-hidden="true"/>
        </button>
      </div>
    </div>
  </section>;

  const sidebarAction = collapsed ? '展开侧栏' : '收起侧栏';
  return <div className="desktop" data-collapsed={collapsed}
    data-macos-overlay={isTauri() && navigator.platform.startsWith('Mac') || undefined}>{modalHolder}
    <Modal open={workspaceManager} title={name + ' · 独立工作区'} footer={null} destroyOnHidden onCancel={()=>setWorkspaceManager(false)}>
      <Button type="text" icon={<PlusIcon/>} loading={creating} onClick={createTree}>新建独立工作区</Button>
      {workspaceError && <Alert type="warning" title={workspaceError}/>}
      {independentTrees.map(ws => <SidebarRow key={ws.id} name={ws.id.slice(0,8)} action="删除对话"
        onAction={()=>confirmDeleteConversation(ws.id, ws.id.slice(0,8))}>
        <button className="nav-line" title={ws.path} onClick={()=>{setWorkspaceManager(false); openTree(ws.id);}}>
          <GitBranchIcon/><span>{ws.path}</span>
        </button>
      </SidebarRow>)}
      {!independentTrees.length && <p>暂无独立工作区</p>}
    </Modal>
    <Button className="window-sidebar-toggle" type="text" aria-label={sidebarAction} title={sidebarAction}
      aria-controls="workbench-sidebar" aria-expanded={!collapsed} icon={<SidebarSimpleIcon size={18} aria-hidden="true"/>}
      onClick={() => setCollapsed(value => !value)}/>
    <aside id="workbench-sidebar" className="sidebar" aria-label="项目导航" inert={collapsed} aria-hidden={collapsed}>
      <div className="side-title" data-tauri-drag-region />
      <div className="side-tools"><Input ref={input} aria-label="搜索任务和工作区" placeholder="搜索任务和工作区" prefix={<MagnifyingGlassIcon/>}
        value={search} onChange={e => { setSearch(e.target.value); if (directory) toggle(directory, true); }} allowClear/>
        <button className="nav-line" aria-current={active === 'new' && !conversation.length && !projectTask ? 'page' : undefined} onClick={() => openDraft(false)}><PlusIcon/>新建任务</button>
      </div>
      <nav className="side-scroll">
        <div className="group-label">项目<Button type="text" aria-label="添加项目" title="添加项目" icon={<FolderPlusIcon/>} disabled={busy || !isTauri()} onClick={() => chooseProject()}/></div>
        {roots.map(root => <Fragment key={root}>
          <SidebarRow name={nameOf(root)} items={[{key:'workspaces', label:'独立工作区', icon:<GitBranchIcon/>, onClick:() => {
            if (root === directory) setWorkspaceManager(true);
            else void chooseProject(root, undefined, {kind:'workspaces'});
          }}]} action="移除项目" onAction={() => confirmRemoveProject(root)} disabled={busy}>
          <button className="nav-line repo-row" title={root} aria-current={root === directory ? 'page' : undefined}
            aria-expanded={expanded.has(root)} aria-controls={'project-children-' + encodeURIComponent(root)} onClick={() => toggle(root)}>
            <CaretRightIcon className="repo-caret" aria-hidden="true"/><FolderOpenIcon/><span className="repo-name">{nameOf(root)}</span>
            {root === directory && needsMe > 0 && <span className="attention-count" title={needsMe + ' 个任务需要处理'} aria-label={needsMe + ' 个任务需要处理'}>{needsMe}</span>}</button>
          {expanded.has(root) && <Button type="text" size="small" title="刷新任务" aria-label={'刷新 ' + nameOf(root) + ' 的任务'}
            disabled={busy} icon={<ArrowClockwiseIcon size={16} aria-hidden="true"/>} onClick={() => refreshProjectTasks(root)}/>}
          <Button type="text" title="新建任务" aria-label={'在 ' + nameOf(root) + ' 中新建任务'} disabled={busy}
            icon={<NotePencilIcon size={16} aria-hidden="true"/>} onClick={() => composeTask(root)}/>
          </SidebarRow>
          <div id={'project-children-' + encodeURIComponent(root)} inert={!expanded.has(root)}>
            <Collapse ghost destroyOnHidden activeKey={expanded.has(root) ? [root] : []}
              styles={{header:{display:'none'}, body:{padding:0}}}
              items={[{key:root, children:root === directory
                ? <ProjectChildren entries={entries} filter={filter} open={openItem} disabled={busy}
                    current={key => key === 'run/' + currentRun?.id ? active === 'new' : active === key}
                    removeChat={confirmDeleteConversation} removeRun={confirmDeleteRun}/>
                : <OtherProjectChildren root={root} filter={filter} open={intent => { if (!busy) void chooseProject(root, undefined, intent); }}/>}]} />
          </div>
        </Fragment>)}
        {!roots.length && <button className="nav-line" onClick={() => chooseProject()} disabled={busy || !isTauri()}><FolderOpenIcon/>打开仓库…</button>}
      </nav>
      <div className="side-footer">
        <button className="nav-line" aria-current={active === 'instructions/instructions' ? 'page' : undefined} onClick={()=>openTab({kind:'instructions',id:'instructions',title:'指令管理'})}><ListBulletsIcon/>指令管理</button>
        <button className="nav-line" aria-current={active === 'deliverables/deliverables' ? 'page' : undefined} onClick={()=>openTab({kind:'deliverables',id:'deliverables',title:'交付内容管理'})}><FilesIcon/>交付内容管理</button>
        <button className="nav-line" aria-current={active === 'flows/flows' ? 'page' : undefined} onClick={openFlows}><FlowArrowIcon/>流程编排</button>
        <Dropdown trigger={['click']} placement="topLeft" menu={{
          selectable:true, selectedKeys:[appearance.id], items:paletteIds.map(id => ({
            key:id, label:palettes[id].name, icon:<span className="theme-dot" style={{backgroundColor:palettes[id].primary.base}}/>,
            onClick:()=>appearance.select(id),
          })),
        }}><button className="nav-line" aria-label={`主题：${palettes[appearance.id].name}`}><PaletteIcon/>主题</button></Dropdown>
        <button className="nav-line" aria-current={active === 'settings/settings' ? 'page' : undefined} onClick={() => openTab({kind:'settings',id:'settings',title:'设置'})}><GearSixIcon/>设置</button></div>
      <SidebarDivider/>
    </aside>
    <div className="desk-main">
      <div className="tab-shell" data-tauri-drag-region>
        <Tabs className="desk-tabs" type="editable-card" hideAdd activeKey={active} onChange={select}
          onEdit={(key, action) => {if (action === 'remove' && typeof key === 'string') close(key);}}
          items={[{ key:'new', label:<span className="tab-title" title={taskTabTitle}>{taskTabTitle}</span>, icon:conversation.length ? <StackIcon/> : <TerminalWindowIcon/>, closable:false },
            ...tabs.map(tab => ({ key:tabKey(tab), label:<span className="tab-title" title={tab.title}>{tab.title}</span>,
              icon:tabIcon(tab), closable:true }))]}/>
        <nav className="tab-tools" aria-label="开发工具">
        <Dropdown trigger={['click']} placement="bottomRight" disabled={!directory} autoFocus
          menu={{selectable:true, selectedKeys:[toolWorkspace], onClick:({key})=>setToolWorkspace(key),
            items:[{type:'group', label:'工具目录', children:[
              {key:'', label:rootLabel, title:directory},
              ...[...worktrees].filter(([key]) => !project?.workspaces.some(ws => ws.id === key && ws.path === directory)).map(([key,label])=>({key,label})),
            ]}]}}>
          <Button type="text" disabled={!directory} aria-haspopup="menu"
            aria-label={directory ? '工具目录：'+toolLocation : '工具目录'}
            title={directory ? '工具目录：'+toolLocation : '请先打开仓库'} icon={<TreeStructureIcon aria-hidden="true"/>}/>
        </Dropdown>
        {toolOrder.map(tool => {
          const Icon = toolIcons[tool];
          const isCurrent = currentTab?.kind === 'tool' && currentTab.tool === tool;
          return <Tooltip key={tool} placement="bottom" trigger={['hover','focus']}
            title={directory ? toolNames[tool] : toolNames[tool]+' · 请先打开仓库'}>
            <Button type="text" disabled={!directory} aria-label={toolNames[tool]} aria-current={isCurrent ? 'page' : undefined}
              icon={<Icon weight={isCurrent ? 'bold' : 'regular'} aria-hidden="true"/>} onClick={()=>openTool(tool)}/>
          </Tooltip>;
        })}
        <span className="tab-tools-divider" aria-hidden="true"/>
        <Dropdown trigger={['click']} menu={{items:[
          ...[{key:'new',label:taskTabTitle},...tabs.map(t=>({key:tabKey(t),label:t.title}))].filter(t=>t.key!==active).map(t=>({...t,onClick:()=>{setSecondary(t.key);setReview(undefined);}})),
          ...(directory ? [{key:'split-terminal',label:'新终端分屏',onClick:()=>openTool('terminal',true)}] : []),
          ...(secondary ? [
            {key:'direction',label:direction==='columns'?'切为上下分屏':'切为左右分屏',onClick:()=>setDirection(d=>d==='columns'?'rows':'columns')},
            {key:'merge',label:'合并窗格',onClick:()=>setSecondary(undefined)}
          ] : [])
        ]}}><Button ref={terminalMenu} type="text" aria-label="分屏" title="分屏" disabled={!tabs.length && !directory} icon={<SquareSplitHorizontalIcon aria-hidden="true"/>}/></Dropdown>
        </nav>
      </div>
      {message && <Alert showIcon type="warning" title={message} action={listError && <Button onClick={refresh}>重试</Button>}/>}
      <div className="working-area">
        <DocumentArea split={secondary ? direction : undefined}>
          <div className="tab-content" data-secondary={secondary==='new'} hidden={active !== 'new' && secondary!=='new'}>{draft}
            {conversation.length > 0 && (runPage || <Spin aria-label="正在读取任务进度"/>)}
          </div>
          {tabs.map(tab => {
            const key = tabKey(tab);
            const workspace = tab.kind === 'session' ? project?.workspaces.find(ws=>ws.id===tab.id) : undefined;
            const Panel = tab.kind === 'tool' ? toolPanels[tab.tool] : undefined;
            const isTerminal = tab.kind === 'tool' && tab.tool === 'terminal';
            return <div key={key} className={isTerminal ? 'tab-content terminal-tab' : 'tab-content'} data-secondary={secondary===key} hidden={active !== key && secondary!==key}>
              {isTerminal && <Button className="terminal-close" type="text" size="small" aria-label="关闭终端" title="关闭终端"
                icon={<XIcon size={16} aria-hidden="true"/>} onClick={() => { void close(key); terminalMenu.current?.focus(); }}/>}
              {Panel && tab.kind === 'tool' && directory ? <Panel directory={directory} workspace={tab.workspace} visible={active === key || secondary === key} onDirty={dirty=>setDirty(key,dirty)}/> : tab.kind === 'deliverables' ? <DeliverablePanel onDirty={dirty=>setDirty(key,dirty)}/> : tab.kind === 'instructions' ? <InstructionPanel onDirty={dirty=>setDirty(key,dirty)}/> : tab.kind === 'flows' ? <TemplatePanel onDirty={dirty=>setDirty(key,dirty)}/> : tab.kind === 'settings' ? <SettingsPanel onDirty={dirty=>setDirty(key,dirty)}/> : tab.kind === 'session' && directory && workspace ? <WorkspaceConversation visible={active === key || secondary === key} directory={directory} workspace={workspace}
                session={openTree} openFiles={()=>openTool('files', false, workspace.path === directory ? '' : workspace.id)} onDirty={dirty=>setDirty(key,dirty)} review={(workspace,step)=>{returnFocus.current=document.activeElement as HTMLElement;setReview({workspace,step});}}
                flowDraft={drafts['flow/' + tab.id] ?? emptyDraft} updateFlowDraft={change=>updateDraft('flow/' + tab.id,change)}
                draft={drafts[tab.id] ?? emptyDraft} setDraft={draft=>updateDraft(tab.id,()=>draft)}
                sent={sentDraft=>{
                  updateDraft(tab.id, current=>{
                    if (current === sentDraft) return emptyDraft;
                    const prefix = sentDraft.text + '\n\n';
                    return {
                      text: current.text === sentDraft.text ? '' : current.text.startsWith(prefix) ? current.text.slice(prefix.length) : current.text,
                      images: current.images.filter(image=>!sentDraft.images.includes(image)),
                      files: current.files.filter(file=>!sentDraft.files.includes(file)),
                    };
                  });
                  setProject(current=>current?.root === directory ? {...current,
                    workspaces:current.workspaces.map(ws=>ws.id===tab.id ? {...ws,conversationDeleted:false,running:true} : ws)} : current);
                }}/>
                : <Spin aria-label="正在读取任务"/>}
            </div>;
          })}
        </DocumentArea>
        {directory && review && <DiffPanel key={review.workspace} directory={directory} {...review} close={closeReview}
          append={text=>{updateDraft(review.workspace, current=>({...current, text:current.text ? current.text+'\n\n'+text : text})); openTree(review.workspace);}}/>}
      </div>
    </div>
  </div>;
}
