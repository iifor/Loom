import { CodeIcon, CpuIcon, PlanetIcon, SparkleIcon } from '@phosphor-icons/react';
import { agentNames } from '../../shared/agents';
import './agent.css';

export const agentIcons: Record<string, typeof CpuIcon> = { claude: SparkleIcon, codex: CodeIcon, antigravity: PlanetIcon };

// One glyph per Agent, shared by the flow canvas, step lists, replies and settings, so an Agent is recognised without reading its name.
export function AgentGlyph({ agent, large }: { agent: string; large?: boolean }) {
  const Icon = agentIcons[agent] ?? CpuIcon;
  return <span className="agent-glyph" data-large={large || undefined}><Icon size={large ? 16 : 12} weight="bold" aria-hidden="true"/></span>;
}

export function AgentMark({ agent, pulse }: { agent: string; pulse?: boolean }) {
  return <span className="agent-mark" data-pulse={pulse || undefined}><AgentGlyph agent={agent}/>{agentNames[agent] ?? agent}</span>;
}
