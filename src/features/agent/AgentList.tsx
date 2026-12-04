import { useContext } from 'react';
import { Alert, Button, Empty } from 'antd';
import { ArrowClockwiseIcon, CheckIcon } from '@phosphor-icons/react';
import { AgentDetection, AgentInventory, type InstalledAgent } from './AgentPicker';
import { AgentGlyph } from './AgentMark';
import './agent.css';

function capabilities(agent: InstalledAgent) {
  const supported = [];
  if (agent.worker) supported.push('任务执行');
  if (agent.session) supported.push('会话');
  if (agent.id === 'codex') supported.push('协调');
  return supported.length ? supported.join(' · ') : '仅检测到 CLI';
}

// Detected Agents with the default chosen in place; only Agents that can run steps can become the default.
export function AgentList({ defaultWorker, onDefault, disabled }: {
  defaultWorker?: string; onDefault: (id: string) => void; disabled?: boolean;
}) {
  const agents = useContext(AgentInventory);
  const { loading, error, refresh } = useContext(AgentDetection);
  const missing = !loading && !error && !!defaultWorker && !agents.some(agent => agent.id === defaultWorker && agent.worker);
  return <section className="settings-section" aria-labelledby="agent-list-title">
    <div className="settings-section-title">
      <h2 id="agent-list-title">Agent</h2>
      <Button type="text" size="small" icon={<ArrowClockwiseIcon aria-hidden="true"/>} loading={loading} onClick={refresh}>重新检测</Button>
    </div>
    {error && <Alert type="error" showIcon title={agents.length ? '检测失败，当前显示上次结果。' : '未能检测本机 Agent。'}/>}
    {missing && <Alert type="warning" showIcon title={`默认 Agent「${defaultWorker}」未检测到，请重新选择。`}/>}
    {agents.length > 0 ? <ul className="agent-list">
      {agents.map(agent => {
        const isDefault = agent.worker && agent.id === defaultWorker;
        return <li key={agent.id} className="agent-row" data-default={isDefault || undefined}>
          <AgentGlyph agent={agent.id} large/>
          <div className="agent-identity">
            <span><strong>{agent.name}</strong><small>{capabilities(agent)}</small></span>
            <code title={agent.path}>{agent.path}{agent.configuredModel && ' · ' + agent.configuredModel}</code>
          </div>
          {isDefault ? <span className="agent-default"><CheckIcon size={14} weight="bold" aria-hidden="true"/>默认执行</span>
            : agent.worker && <Button size="small" disabled={disabled} onClick={() => onDefault(agent.id)}
              aria-label={'将 ' + agent.name + ' 设为默认执行 Agent'}>设为默认</Button>}
        </li>;
      })}
    </ul> : !loading && !error && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到已安装的 Agent CLI"/>}
  </section>;
}
