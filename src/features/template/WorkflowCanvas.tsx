import { memo, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import dagre from '@dagrejs/dagre';
import { Background, BaseEdge, ControlButton, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnConnectEnd, type XYPosition } from '@xyflow/react';
import { Button, Popover } from 'antd';
import { ArrowsInCardinalIcon, CpuIcon, EyeIcon, FlowArrowIcon, GitForkIcon, PlusIcon, ShieldCheckIcon, TerminalWindowIcon, TreeStructureIcon, UserCheckIcon } from '@phosphor-icons/react';
import type { Template } from './types';
import { agentNames } from '../run/useTaskRuns';
import { agentIcons } from '../agent/AgentMark';
import '@xyflow/react/dist/style.css';
import './template.css';

type Steps = Template['steps'];
export interface StepStatus { state: string; label: string }
type StepNode = Node<{ step: Steps[number]; index: number; status?: StepStatus }, 'step'>;
export interface WorkflowLink { from: string; to: string; kind: 'dependency' | 'return' }
type FlowEdge = Edge<{ link: WorkflowLink; bends?: XYPosition[]; lane?: number }>;
interface Editing {
  onAdd: (between?: WorkflowLink, after?: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  connectionIssue: (from: string, to: string) => string | undefined;
  onConnect: (from: string, to: string) => void;
  returnIssue: (from: string, to: string) => string | undefined;
  onReturn: (from: string, to: string) => void;
  onDisconnect: (link: WorkflowLink) => void;
  onRemoveSelected: () => void;
  onDuplicateSelected: () => void;
  onMoveSelected: (offset: number) => void;
  onRename: () => void;
  onOpenYaml: () => void;
}
interface Props {
  steps: Steps;
  selected: number;
  disabled?: boolean;
  onSelect: (index: number) => void;
  // Without editing callbacks the canvas only shows progress: nodes can be selected but not moved or linked.
  edit?: Editing;
  status?: Record<string, StepStatus>;
}

const width = 204, height = 66;
const fit = { padding: 0.24, maxZoom: 1.1 };
const idPrefix = 'step-';
const nodeId = (key: string) => idPrefix + encodeURIComponent(key);
const stepKey = (id: string) => decodeURIComponent(id.slice(idPrefix.length));
const labels = {
  'controls.ariaLabel': '画布视图', 'controls.zoomIn.ariaLabel': '放大', 'controls.zoomOut.ariaLabel': '缩小',
  'controls.fitView.ariaLabel': '适应画布', 'handle.ariaLabel': '连接端口',
  'node.a11yDescription.default': '按回车或空格选择步骤，用方向键移动节点，按 Delete 删除选中步骤。',
  'edge.a11yDescription.default': '按回车或空格选择连线。按 I 插入步骤，按 Delete 断开连线。',
};

// Return ports sit on the right side at these heights; lanes are assigned from the same numbers.
const returnOut = 0.35, returnIn = 0.65;

const StepCard = memo(function StepCard({ data: { step, index, status }, isConnectable }: NodeProps<StepNode>) {
  const kind = step.kind ?? 'agent';
  const NodeIcon =
    kind === 'human'
      ? UserCheckIcon
      : kind === 'command'
        ? TerminalWindowIcon
        : kind === 'expand'
          ? TreeStructureIcon
          : (agentIcons[step.agent] ?? CpuIcon);
  const subtitle =
    kind === 'human'
      ? '人工审批'
      : kind === 'command'
        ? (step.run?.trim() || '本地命令')
        : kind === 'expand'
          ? (step.v2Extra?.subflow?.length ? step.v2Extra.subflow.map(s => s.key).join(' → ') : '子任务展开')
          : [agentNames[step.agent] ?? step.agent, step.model].filter(Boolean).join(' · ');
  const fullSubtitle = [subtitle, status?.label].filter(Boolean).join(' · ');
  return <>
    <Handle type="target" id="in" position={Position.Top} isConnectable={isConnectable} title="接收前置步骤"/>
    <div className="graph-node-body">
      <span className="graph-node-icon" data-kind={kind}><NodeIcon aria-hidden="true" size={19}/></span>
      <div className="graph-node-text"><strong title={step.key}>{step.key}</strong><small title={fullSubtitle}>{fullSubtitle}</small></div>
      <span className="graph-node-meta">
        <span className="graph-node-index">{String(index + 1).padStart(2, '0')}</span>
        <span className="graph-node-flags">
          {step.output?.read_only && <EyeIcon aria-label="只读执行" size={13}/>}
          {kind !== 'human' && step.requires_approval && <ShieldCheckIcon className="graph-approval" aria-label="执行前确认" size={13}/>}
        </span>
      </span>
    </div>
    <Handle type="source" id="out" position={Position.Bottom} isConnectable={isConnectable} title="连接后续步骤"/>
    <Handle className="return-port" type="source" id="return-out" position={Position.Right} style={{ top: returnOut * 100 + '%' }} isConnectable={isConnectable} title="打回到上游步骤"/>
    <Handle className="return-port" type="target" id="return-in" position={Position.Right} style={{ top: returnIn * 100 + '%' }} isConnectable={isConnectable} title="接收打回"/>
  </>;
});
const nodeTypes = { step: StepCard };

function RoutedEdge({id,sourceX,sourceY,targetX,targetY,data,markerEnd,interactionWidth}: EdgeProps<FlowEdge>) {
  const points = [{x:sourceX,y:sourceY+10}, ...(data?.bends ?? []), {x:targetX,y:targetY-10}, {x:targetX,y:targetY}];
  let path = `M ${sourceX} ${sourceY}`;
  for (let i=0; i<points.length-1; i++) {
    const a=points[i], b=points[i+1];
    path += ` Q ${a.x} ${a.y} ${(a.x+b.x)/2} ${(a.y+b.y)/2}`;
  }
  return <BaseEdge id={id} path={path + ` L ${targetX} ${targetY}`} markerEnd={markerEnd} interactionWidth={interactionWidth}/>;
}
// Return links leave the right side, run up a lane beside the graph and come back in, so they never cross step cards.
function ReturnEdge({id,sourceX,sourceY,targetX,targetY,data,markerEnd,interactionWidth}: EdgeProps<FlowEdge>) {
  const x = Math.max(sourceX, targetX) + 22 + (data?.lane ?? 0) * 14;
  const dir = Math.sign(targetY - sourceY) || 1, r = Math.min(6, Math.abs(targetY - sourceY) / 2);
  const path = `M ${sourceX} ${sourceY} H ${x - r} Q ${x} ${sourceY} ${x} ${sourceY + dir * r}`
    + ` V ${targetY - dir * r} Q ${x} ${targetY} ${x - r} ${targetY} H ${targetX}`;
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={interactionWidth}/>;
}
const edgeTypes = { routed: RoutedEdge, return: ReturnEdge };

// Interval colouring: return links whose vertical runs overlap get separate lanes, shorter spans stay closest to the cards.
function returnLanes(steps: Steps, top: (key: string) => number | undefined) {
  const spans = steps.flatMap(step => {
    const from = top(step.key), to = step.on_return && top(step.on_return.target);
    if (from === undefined || to === undefined) return [];
    const a = from + height * returnOut, b = to + height * returnIn;
    return [{ key: step.key, low: Math.min(a, b), high: Math.max(a, b) }];
  }).sort((p, q) => (p.high - p.low) - (q.high - q.low));
  const lanes: { low: number; high: number }[][] = [];
  const result = new Map<string, number>();
  for (const span of spans) {
    let lane = lanes.findIndex(used => used.every(u => span.high < u.low || span.low > u.high));
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes[lane].push(span);
    result.set(span.key, lane);
  }
  return result;
}

function arrange(steps: Steps) {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: 'TB', ranksep: 42, nodesep: 58 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const step of steps) graph.setNode(nodeId(step.key), { width, height });
  for (const step of steps) {
    for (const key of step.needs) graph.setEdge(nodeId(key), nodeId(step.key));
  }
  dagre.layout(graph);
  const locations = new Map(steps.map(step => {
    const id = nodeId(step.key), { x, y } = graph.node(id);
    return [id, { x: x - width / 2, y: y - height / 2 }];
  }));
  // A dependency can skip several ranks. Dagre's intermediate points route it around the intervening steps.
  const routes = new Map<string, XYPosition[]>();
  for (const edge of graph.edges()) {
    const points: XYPosition[] = graph.edge(edge).points;
    if (points.length > 3) routes.set(edge.v + ':' + edge.w, points.slice(1,-1));
  }
  return {locations,routes};
}

// Progress is told by the links: the one feeding a running step flows, links out of finished steps settle.
type Flow = 'live' | 'done' | undefined;
function flowEdge(link: WorkflowLink, routes?: Map<string, XYPosition[]>, lane?: number, flow?: Flow): FlowEdge {
  const { kind, from, to } = link;
  const source = nodeId(from), target = nodeId(to);
  const back = kind === 'return';
  const bends = routes?.get(source + ':' + target);
  return {
    id: [kind, source, target].join(':'), source, target, type: back ? 'return' : bends ? 'routed' : 'smoothstep', data: { link, bends, lane },
    sourceHandle: back ? 'return-out' : 'out', targetHandle: back ? 'return-in' : 'in',
    ariaLabel: (back ? '打回' : '依赖') + '：' + from + ' → ' + to,
    className: back ? 'graph-return' : 'graph-dependency' + (flow ? ' graph-' + flow : ''), interactionWidth: 18,
    markerEnd: { type: MarkerType.ArrowClosed,
      color: back ? 'var(--pc-warning)' : flow === 'live' ? 'var(--pc-info)' : flow === 'done' ? 'var(--pc-success)' : 'var(--pc-muted)' },
  };
}

function Canvas({ steps, selected, disabled = false, onSelect, edit, status }: Props) {
  const editable = !!edit && !disabled;
  const id = useId();
  const surface = useRef<HTMLDivElement>(null);
  const { fitView, zoomIn, zoomOut, screenToFlowPosition, flowToScreenPosition, setCenter, getZoom } = useReactFlow();
  const topology = JSON.stringify(steps.map(s => [s.key, s.needs]));
  // Editing a prompt or Agent should not move the graph or reset its viewport.
  const positions = useMemo(() => arrange(steps), [topology]);
  const [manual, setManual] = useState(new Map<string, XYPosition>());
  const droppedAt = useRef<XYPosition | undefined>(undefined);
  const [edgeId, setEdgeId] = useState<string>();
  const [notice, setNotice] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [keyboardLink, setKeyboardLink] = useState<Pick<WorkflowLink,'kind'|'from'>>();
  const [helpOpen, setHelpOpen] = useState(false);
  const finishConnection: OnConnectEnd = (event, {isValid,fromHandle,toHandle}) => {
    setConnecting(false);
    if (!isValid && !toHandle && editable && fromHandle?.id === 'out' && steps.length < 256) {
      const point = 'changedTouches' in event ? event.changedTouches[0] : event;
      const target = point && document.elementFromPoint(point.clientX, point.clientY);
      if (target?.classList.contains('react-flow__pane') && surface.current?.contains(target)) {
        const drop = screenToFlowPosition({x:point.clientX, y:point.clientY});
        droppedAt.current = {x:drop.x - width / 2, y:drop.y - height / 2};
        setManual(new Map(nodes.map(node => [node.id, node.position])));
        edit?.onAdd(undefined, stepKey(fromHandle.nodeId));
        return;
      }
    }
    if (isValid || !fromHandle || !toHandle) return;
    const [output,input] = fromHandle.type === 'source' ? [fromHandle,toHandle] : [toHandle,fromHandle];
    const back = output.id === 'return-out';
    const paired = output.type === 'source' && input.type === 'target' && (back ? input.id === 'return-in' : input.id === 'in');
    const reason = paired ? (back ? edit?.returnIssue : edit?.connectionIssue)?.(stepKey(output.nodeId),stepKey(input.nodeId)) : undefined;
    setNotice(reason ?? (back ? '请把右侧打回端口连到上游步骤右侧的接收端口。' : '请将底部输出端连接到顶部输入端。'));
  };
  const nodes: StepNode[] = useMemo(() => steps.map((step, index) => {
    const id = nodeId(step.key);
    const state = status?.[step.key];
    return { id, type: 'step', width, height, position: manual.get(id) ?? positions.locations.get(id)!,
      data: { step, index, status: state }, selected: index === selected && !edgeId, className: state && 'graph-' + state.state,
      ariaLabel: '步骤 ' + (index + 1) + '，' + step.key + (state ? '，' + state.label : ''),
      ariaRole: 'button', domAttributes: {'aria-pressed':index===selected && !edgeId} };
  }), [steps, status, manual, positions, selected, edgeId]);
  const edges = useMemo(() => {
    const yById = new Map(nodes.map(n => [n.id, n.position.y]));
    const lanes = returnLanes(steps, key => yById.get(nodeId(key)));
    const list = steps.flatMap(step => {
      const live = status?.[step.key]?.state === 'running';
      const incoming = step.needs.map(from => flowEdge({ from, to: step.key, kind: 'dependency' }, manual.size ? undefined : positions.routes,
        undefined, live ? 'live' : status?.[from]?.state === 'succeeded' ? 'done' : undefined));
      if (step.on_return) incoming.push(flowEdge({ from: step.key, to: step.on_return.target, kind: 'return' }, undefined, lanes.get(step.key)));
      return incoming.map(e => edit ? e : { ...e, selectable: false, focusable: false });
    });
    return list.map(edge => edge.id === edgeId ? { ...edge, selected: true } : edge);
  }, [steps, nodes, status, manual, positions, edit, edgeId]);
  const chosen = edges.find(edge => edge.id === edgeId);
  const link = chosen?.data?.link;
  const selectedNode = nodes[selected];
  const canAdd = editable && steps.length < 256;
  function addStep(between?: WorkflowLink, after?: string) {
    if (!canAdd) return;
    setEdgeId(undefined);
    setNotice('');
    edit?.onAdd(between, after);
    surface.current?.focus({preventScroll:true});
  }
  function disconnect() {
    if (!editable || !link) return;
    setEdgeId(undefined);
    edit?.onDisconnect(link);
    surface.current?.focus({preventScroll:true});
  }
  function autoArrange() {
    setManual(new Map());
    requestAnimationFrame(() => { void fitView(fit); });
  }
  function selectRelative(offset: number) {
    const index = selected < 0 ? (offset > 0 ? 0 : nodes.length - 1)
      : Math.max(0, Math.min(nodes.length - 1, selected + offset));
    const node = nodes[index];
    if (!node) return;
    setEdgeId(undefined);
    onSelect(index);
    surface.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)?.focus({preventScroll:true});
  }
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const key = event.key.toLowerCase();
    const removeKey = key === 'delete' || key === 'backspace';
    if (event.repeat && !['[',']','arrowup','arrowdown','+','=','-'].includes(key)) return;
    if (keyboardLink && editable && edit) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (key === 'escape') { setKeyboardLink(undefined); setNotice(''); }
      else if (key === 'arrowdown' || key === ']') { setNotice(''); selectRelative(1); }
      else if (key === 'arrowup' || key === '[') { setNotice(''); selectRelative(-1); }
      else if (key === 'enter' && selectedNode && !event.repeat) {
        const to = selectedNode.data.step.key;
        const back = keyboardLink.kind === 'return';
        const issue = (back ? edit.returnIssue : edit.connectionIssue)(keyboardLink.from, to);
        if (issue) setNotice(issue);
        else {
          (back ? edit.onReturn : edit.onConnect)(keyboardLink.from, to);
          setKeyboardLink(undefined);
          setNotice('');
          surface.current?.focus({preventScroll:true});
        }
      } else return;
    } else if (event.altKey) {
      if (!editable || !selectedNode || event.ctrlKey || event.metaKey || event.shiftKey || !['arrowup','arrowdown'].includes(key)) return;
      edit?.onMoveSelected(key === 'arrowup' ? -1 : 1);
    } else if (event.ctrlKey || event.metaKey) {
      if (!editable) return;
      if (key === 'd' && !event.shiftKey && selectedNode && canAdd) {
        edit?.onDuplicateSelected();
      } else if (key === 'z' || (key === 'y' && !event.shiftKey)) {
        if (key === 'y' || event.shiftKey) edit?.onRedo(); else edit?.onUndo();
      } else return;
      setEdgeId(undefined);
      surface.current?.focus({preventScroll:true});
    } else if (key === 'escape') {
      setHelpOpen(false);
      setEdgeId(undefined);
      setNotice('');
      if (editable) onSelect(-1);
    } else if (key === '?' && edit) setHelpOpen(!helpOpen);
    else if ((key === '[' || key === ']') && !disabled) selectRelative(key === '[' ? -1 : 1);
    else if (key === 'f') void fitView(fit);
    else if (key === 'l' && editable) autoArrange();
    else if (key === 'y' && editable && steps.length) edit?.onOpenYaml();
    else if (key === 'f2' && editable && selectedNode) edit?.onRename();
    else if ((key === 'c' || key === 'r') && editable && selectedNode && steps.length > 1) {
      setNotice('');
      setKeyboardLink({kind:key === 'r' ? 'return' : 'dependency', from:selectedNode.data.step.key});
    }
    else if (key === '+' || key === '=') void zoomIn();
    else if (key === '-') void zoomOut();
    else if (key === 'n' && canAdd && (!event.shiftKey || selectedNode)) addStep(undefined, event.shiftKey ? selectedNode.data.step.key : undefined);
    else if (key === 'insert' && canAdd && link?.kind !== 'return') addStep(link, selectedNode?.data.step.key);
    else if (key === 'i' && canAdd && link?.kind === 'dependency') addStep(link);
    else if (removeKey && editable && link) disconnect();
    else if (removeKey && editable && selectedNode) {
      surface.current?.focus({preventScroll:true});
      edit?.onRemoveSelected();
    }
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  useEffect(() => {
    const canvas = surface.current;
    if (!canvas) return;
    const scope = canvas.closest('.workflow-studio') ?? canvas;
    let ownsFocus = scope.contains(document.activeElement);
    function trackOwner(event: Event) {
      if (event.target instanceof Element && event.target !== document.body) {
        ownsFocus = scope.contains(event.target);
      }
    }
    function handleKey(event: KeyboardEvent) {
      const target = event.target;
      if (!(target instanceof Element) || !canvas?.getClientRects().length) return;
      if (!scope.contains(target) && !(target === document.body && ownsFocus)) return;
      if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"]')) return;
      if (Array.from(document.querySelectorAll('[role="dialog"]')).some(dialog => dialog.getClientRects().length && !dialog.contains(canvas))) return;
      shortcut(event);
    }
    document.addEventListener('focusin', trackOwner, true);
    document.addEventListener('pointerdown', trackOwner, true);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('focusin', trackOwner, true);
      document.removeEventListener('pointerdown', trackOwner, true);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, []);

  const hasSteps = steps.length > 0;
  useEffect(() => {
    const element = surface.current;
    if (!element || !hasSteps) return;
    let frame: number;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      if (element.clientWidth && element.clientHeight) frame = requestAnimationFrame(() => {
        void fitView(fit);
        observer.disconnect();
      });
    });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [hasSteps, fitView]);

  const previousKeys = useRef(positions.locations);
  useEffect(() => {
    const old = previousKeys.current;
    previousKeys.current = positions.locations;
    if (old !== positions.locations) {
      setManual(points => [...points.keys()].some(id => !positions.locations.has(id))
        ? new Map([...points].filter(([id]) => positions.locations.has(id))) : points);
    }
    if (!old.size || !selectedNode || old.has(selectedNode.id)) return;
    const drop = droppedAt.current;
    if (drop) {
      droppedAt.current = undefined;
      setManual(points => new Map(points).set(selectedNode.id, drop));
      return;
    }
    const center = {x:selectedNode.position.x + width / 2, y:selectedNode.position.y + height / 2};
    const point = flowToScreenPosition(center);
    const rect = surface.current?.getBoundingClientRect();
    if (rect && (point.x < rect.left + width * getZoom() / 2 || point.x > rect.right - width * getZoom() / 2 ||
      point.y < rect.top + height * getZoom() / 2 || point.y > rect.bottom - height * getZoom() / 2)) {
      void setCenter(center.x, center.y, {zoom:getZoom()});
    }
  }, [positions, selectedNode, flowToScreenPosition, getZoom, setCenter]);

  const title = edit ? '流程画布' : '流程进度';
  return <section className="workflow-graph" aria-label={title} data-readonly={!edit || undefined} data-connecting={connecting || undefined}>
    {!edit && <div className="flow-section-title"><h2><GitForkIcon size={17} aria-hidden="true"/>{title}</h2></div>}
    <div className="graph-viewport" ref={surface} tabIndex={0} aria-label="流程画布操作区"
      onPointerDownCapture={() => { if (keyboardLink) { setKeyboardLink(undefined); setNotice(''); } }}
      onBlur={event => {
        if (keyboardLink && !event.currentTarget.contains(event.relatedTarget)) {
          setKeyboardLink(undefined);
          setNotice('');
        }
      }}>
      {edit && <Button className="graph-add" disabled={disabled || steps.length >= 256} icon={<PlusIcon aria-hidden="true"/>}
        title="添加独立步骤 (N)" onClick={() => addStep()}>添加步骤</Button>}
      <ReactFlow<StepNode, FlowEdge> id={id} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={fit}
        aria-label="流程步骤与连线" ariaLabelConfig={labels} proOptions={{ hideAttribution: true }} minZoom={0.08} maxZoom={2} deleteKeyCode={null}
        selectionKeyCode={null} multiSelectionKeyCode={null} nodesDraggable={editable} nodesConnectable={editable}
        elementsSelectable={!disabled} edgesReconnectable={false} zoomOnDoubleClick={false} panOnScroll zoomOnScroll={false}
        onPaneClick={() => {
          setEdgeId(undefined);
          setNotice('');
          if (editable) onSelect(-1);
          surface.current?.focus({preventScroll:true});
        }}
        onNodesChange={changes => {
          if (disabled) return;
          if (!edit) changes = changes.filter(change => change.type === 'select');
          const moved = new Map<string, XYPosition>();
          for (const change of changes) {
            if (change.type === 'position' && change.position) moved.set(change.id, change.position);
            if (change.type === 'select' && change.selected) {
              const node = nodes.find(n => n.id === change.id);
              if (node) { setEdgeId(undefined); onSelect(node.data.index); }
            }
          }
          if (moved.size) setManual(old => new Map([...old, ...moved]));
        }}
        onNodeClick={(event, node) => {
          if (disabled) return;
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({preventScroll:true});
          setNotice('');
          setEdgeId(undefined);
          onSelect(node.data.index);
        }}
        onEdgeClick={(_, edge) => {
          if (!editable) return;
          onSelect(-1);
          setEdgeId(edge.id);
          surface.current?.focus({preventScroll:true});
        }}
        onEdgesChange={changes => {
          for (const c of changes) if (c.type === 'select') {
            if (c.selected) {
              if (editable) onSelect(-1);
              surface.current?.focus({preventScroll:true});
            }
            setEdgeId(current => c.selected ? c.id : current === c.id ? undefined : current);
          }
        }}
        isValidConnection={c => editable && (c.sourceHandle === 'out' && c.targetHandle === 'in'
          ? !edit?.connectionIssue(stepKey(c.source), stepKey(c.target))
          : c.sourceHandle === 'return-out' && c.targetHandle === 'return-in' && !edit?.returnIssue(stepKey(c.source), stepKey(c.target)))}
        onConnectStart={() => {setNotice('');setConnecting(true);}} onClickConnectStart={() => {setNotice('');setConnecting(true);}}
        onConnectEnd={finishConnection} onClickConnectEnd={finishConnection}
        onConnect={c => (c.sourceHandle === 'return-out' ? edit?.onReturn : edit?.onConnect)?.(stepKey(c.source), stepKey(c.target))}>
        <Background id={id} gap={20} size={1.2} color="var(--pc-border-strong)"/>
        {!!steps.length && <Controls orientation="horizontal" showInteractive={false} fitViewOptions={fit}>
          <ControlButton title="自动排列 (L)" aria-label="自动排列" onClick={autoArrange}><TreeStructureIcon/></ControlButton>
        </Controls>}
      </ReactFlow>
      {!steps.length && <div className="graph-empty"><FlowArrowIcon size={28}/><span>添加第一个步骤，开始编排流程</span></div>}
    </div>
    <div className="graph-caption">
      {keyboardLink ? <span role="status">{notice && notice + ' '}{keyboardLink.kind === 'return' ? '打回' : '依赖'} · {keyboardLink.from} → {selectedNode?.data.step.key}（↑/↓ 选目标，Enter 连接，Esc 取消）</span> : link && edit ? <>
        <span className="graph-link-name" title={chosen?.ariaLabel}>{link.kind === 'return' ? '打回' : '依赖'} · {link.from} → {link.to}</span>
      </> : notice ? <span className="graph-notice" role="status">{notice}</span> : <>
        <span className="graph-legend"><i/>前置依赖</span>{edit && <span className="graph-legend graph-legend-return"><i/>打回</span>}
        <span className="graph-hint"><ArrowsInCardinalIcon size={13} aria-hidden="true"/>{edit ? '拖底部端口连依赖，拖右侧端口连打回' : '点选步骤查看详情'}</span>
      </>}
      {edit && <Popover trigger="click" open={helpOpen} onOpenChange={setHelpOpen} title="画布操作" content={<div className="graph-help">
        <span>拖动空白处或滚动平移，双指捏合缩放</span>
        <span>从底部端口拖到空白处添加后续步骤</span>
        <span>[ / ] 上一步 / 下一步 · F 查看全图 · + / − 缩放 · L 自动排列</span>
        <span>N 添加独立步骤 · Shift + N 添加后续步骤 · Ctrl / ⌘ + D 复制选中步骤 · F2 重命名</span>
        <span>方向键移动焦点节点 · Alt + ↑ / ↓ 调整步骤顺序</span>
        <span>C 创建依赖 · R 创建打回，然后用 ↑ / ↓ 选目标，Enter 确认</span>
        <span>Insert 添加步骤：从选中节点接出，或插入选中的依赖线</span>
        <span>I 在线上插入步骤 · Delete / Backspace 删除选中节点或连线 · Esc 取消选择</span>
        <span>Ctrl / ⌘ + Z 撤销 · Ctrl / ⌘ + Shift + Z 或 Ctrl + Y 重做</span>
        <span>Y 打开 YAML · Ctrl / ⌘ + S 保存 · ? 查看快捷键</span>
      </div>}><Button type="text" size="small">操作指南</Button></Popover>}
    </div>
  </section>;
}

export function WorkflowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props}/></ReactFlowProvider>;
}
