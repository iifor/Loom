import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import dagre from '@dagrejs/dagre';
import { Background, BaseEdge, ControlButton, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnConnectEnd, type XYPosition } from '@xyflow/react';
import { Button } from 'antd';
import { ArrowsInCardinalIcon, CpuIcon, EyeIcon, FlowArrowIcon, GitForkIcon, PlusIcon, ShieldCheckIcon, TerminalWindowIcon, TreeStructureIcon, UserCheckIcon, XIcon } from '@phosphor-icons/react';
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
  onAdd: (between?: WorkflowLink) => void;
  connectionIssue: (from: string, to: string) => string | undefined;
  onConnect: (from: string, to: string) => void;
  returnIssue: (from: string, to: string) => string | undefined;
  onReturn: (from: string, to: string) => void;
  onDisconnect: (link: WorkflowLink) => void;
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
  'node.a11yDescription.default': '按回车或空格选择步骤，用方向键移动节点。在步骤设置中可编辑前置步骤。',
  'edge.a11yDescription.default': '按回车或空格选择连线，在画布下方编辑。',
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
  const { fitView } = useReactFlow();
  const topology = JSON.stringify(steps.map(s => [s.key, s.needs]));
  // Editing a prompt or Agent should not move the graph or reset its viewport.
  const positions = useMemo(() => arrange(steps), [topology]);
  const [manual, setManual] = useState<{ base: typeof positions; points: Map<string, XYPosition> }>();
  const [edgeId, setEdgeId] = useState<string>();
  const [notice, setNotice] = useState('');
  const [connecting, setConnecting] = useState(false);
  const finishConnection: OnConnectEnd = (_, {isValid,fromHandle,toHandle}) => {
    setConnecting(false);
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
    return { id, type: 'step', width, height, position: (manual?.base === positions && manual.points.get(id)) || positions.locations.get(id)!,
      data: { step, index, status: state }, selected: index === selected, className: state && 'graph-' + state.state,
      ariaLabel: '步骤 ' + (index + 1) + '，' + step.key + (state ? '，' + state.label : ''),
      ariaRole: 'button', domAttributes: {'aria-pressed':index===selected} };
  }), [steps, status, manual, positions, selected]);
  const edges = useMemo(() => {
    const yById = new Map(nodes.map(n => [n.id, n.position.y]));
    const lanes = returnLanes(steps, key => yById.get(nodeId(key)));
    const list = steps.flatMap(step => {
      const live = status?.[step.key]?.state === 'running';
      const incoming = step.needs.map(from => flowEdge({ from, to: step.key, kind: 'dependency' }, manual?.base === positions ? undefined : positions.routes,
        undefined, live ? 'live' : status?.[from]?.state === 'succeeded' ? 'done' : undefined));
      if (step.on_return) incoming.push(flowEdge({ from: step.key, to: step.on_return.target, kind: 'return' }, undefined, lanes.get(step.key)));
      return incoming.map(e => edit ? e : { ...e, selectable: false, focusable: false });
    });
    return list.map(edge => edge.id === edgeId ? { ...edge, selected: true } : edge);
  }, [steps, nodes, status, manual, positions, edit, edgeId]);
  const chosen = edges.find(edge => edge.id === edgeId);
  const link = chosen?.data?.link;

  useEffect(() => {
    const element = surface.current;
    if (!element || !positions.locations.size) return;
    let frame: number;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      if (element.clientWidth && element.clientHeight) frame = requestAnimationFrame(() => { void fitView(fit); });
    });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [positions, fitView]);

  const title = edit ? '流程画布' : '流程进度';
  return <section className="workflow-graph" aria-label={title} data-readonly={!edit || undefined} data-connecting={connecting || undefined}>
    {!edit && <div className="flow-section-title"><h2><GitForkIcon size={17} aria-hidden="true"/>{title}</h2></div>}
    <div className="graph-viewport" ref={surface}>
      {edit && <Button className="graph-add" disabled={disabled || steps.length >= 256} icon={<PlusIcon aria-hidden="true"/>}
        onClick={() => {setEdgeId(undefined); edit.onAdd();}}>添加步骤</Button>}
      <ReactFlow<StepNode, FlowEdge> id={id} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={fit}
        aria-label="流程步骤与连线" ariaLabelConfig={labels} proOptions={{ hideAttribution: true }} minZoom={0.08} maxZoom={2} deleteKeyCode={null}
        selectionKeyCode={null} multiSelectionKeyCode={null} nodesDraggable={editable} nodesConnectable={editable}
        elementsSelectable={!disabled} edgesReconnectable={false} zoomOnDoubleClick={false} onPaneClick={() => {setEdgeId(undefined);setNotice('');}}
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
          if (moved.size) setManual(old => ({ base: positions, points: new Map([...(old?.base === positions ? old.points : []), ...moved]) }));
        }}
        onNodeClick={(_, node) => { if (!disabled) {setNotice('');setEdgeId(undefined); onSelect(node.data.index);} }}
        onEdgesChange={changes => {
          for (const c of changes) if (c.type === 'select') setEdgeId(current => c.selected ? c.id : current === c.id ? undefined : current);
        }}
        isValidConnection={c => editable && (c.sourceHandle === 'out' && c.targetHandle === 'in'
          ? !edit?.connectionIssue(stepKey(c.source), stepKey(c.target))
          : c.sourceHandle === 'return-out' && c.targetHandle === 'return-in' && !edit?.returnIssue(stepKey(c.source), stepKey(c.target)))}
        onConnectStart={() => {setNotice('');setConnecting(true);}} onClickConnectStart={() => {setNotice('');setConnecting(true);}}
        onConnectEnd={finishConnection} onClickConnectEnd={finishConnection}
        onConnect={c => (c.sourceHandle === 'return-out' ? edit?.onReturn : edit?.onConnect)?.(stepKey(c.source), stepKey(c.target))}>
        <Background id={id} gap={20} size={1.2} color="var(--pc-border-strong)"/>
        {!!steps.length && <Controls orientation="horizontal" showInteractive={false} fitViewOptions={fit}>
          <ControlButton title="自动排列" aria-label="自动排列" onClick={() => {
            setManual(undefined); requestAnimationFrame(() => { void fitView(fit); });
          }}><TreeStructureIcon/></ControlButton>
        </Controls>}
      </ReactFlow>
      {!steps.length && <div className="graph-empty"><FlowArrowIcon size={28}/><span>添加第一个步骤，开始编排流程</span></div>}
    </div>
    <div className="graph-caption">
      {link && edit ? <>
        <span className="graph-link-name" title={chosen?.ariaLabel}>{link.kind === 'return' ? '打回' : '依赖'} · {link.from} → {link.to}</span>
        {link.kind === 'dependency' && <Button type="text" size="small" icon={<PlusIcon/>} disabled={disabled || steps.length >= 256}
          onClick={() => { setEdgeId(undefined); edit.onAdd(link); }}>插入步骤</Button>}
        <Button type="text" size="small" danger icon={<XIcon/>} disabled={disabled}
          onClick={() => { setEdgeId(undefined); edit.onDisconnect(link); }}>断开连线</Button>
      </> : notice ? <span className="graph-notice" role="status">{notice}</span> : <>
        <span className="graph-legend"><i/>前置依赖</span>{edit && <span className="graph-legend graph-legend-return"><i/>打回</span>}
        <span className="graph-hint"><ArrowsInCardinalIcon size={13} aria-hidden="true"/>{edit ? '悬停步骤，拖底部端口连依赖，拖右侧端口连打回' : '点选步骤查看详情'}</span>
      </>}
    </div>
  </section>;
}

export function WorkflowCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props}/></ReactFlowProvider>;
}
