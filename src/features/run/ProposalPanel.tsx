import { useState } from 'react';
import { Alert, Button, Flex, Input, Typography } from 'antd';
import { invoke } from '@tauri-apps/api/core';

interface Step { requires_approval?:boolean; agent: string; key: string; prompt: string; needs: string[] }
export interface Proposal { id: string; request: string; reason: string; status: string; steps: Step[] }
export function proposalOpen(change?: Proposal) {
  return change?.status === 'preparing' || change?.status === 'pending';
}

const labels: Record<string, string> = {
  preparing: '主 Agent 正在评估', pending: '流程变更待确认', accepted: '本次运行已采用变更',
  rejected: '已保留原流程', unchanged: '主 Agent 建议保留原流程', failed: '未能生成变更提议',
};

// `ask` shows an inline request box; runs with a composer send the request from there instead.
export function ProposalPanel({ directory, run, remaining, change, refresh, ask }: {
  directory: string; run: string; remaining: Step[]; change?: Proposal; refresh: () => void; ask: boolean;
}) {
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(accept?: boolean) {
    setBusy(true);
    setError('');
    try {
      if (accept === undefined) {
        await invoke('request_change', { directory, run, request });
        setRequest('');
      } else {
        await invoke('resolve_change', { directory, run, id: change?.id, accept });
      }
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : '流程变更操作失败');
    } finally {
      setBusy(false);
      refresh();
    }
  }
  const open = proposalOpen(change);
  return <section aria-label="流程变更">
    {change && <Alert type={open ? 'warning' : 'info'} title={labels[change.status]} description={<>
      <div>{change.request}</div>
      {change.reason && <Typography.Paragraph>{change.reason}</Typography.Paragraph>}
      {change.status === 'pending' && <>
        {change.steps.map(step => <div key={step.key}>
          <strong>{remaining.some(old => old.key === step.key) ? step.key : `新增 ${step.key}`}</strong>
          <div>{step.prompt}</div><div>执行 Agent {step.agent}{step.requires_approval ? ' · 执行前需放行' : ' · 自动执行'}</div><div>依赖 {step.needs.join('、') || '无'}</div>
        </div>)}
        {remaining.filter(old => !change.steps.some(step => step.key === old.key)).map(old =>
          <div key={old.key}>移除 {old.key}</div>)}
      </>}
      {open && <Flex gap="small">
        {change.status === 'pending' && <Button type="primary" disabled={busy} onClick={() => submit(true)}>仅本次采用并继续</Button>}
        <Button disabled={busy} onClick={() => submit(false)}>保留原流程并继续</Button>
      </Flex>}
    </>} />}
    {ask && !open && remaining.length > 0 && <Flex gap="small">
      <Input value={request} aria-label="流程调整意图" placeholder="希望怎样调整剩余步骤？"
        onChange={event => setRequest(event.target.value)} />
      <Button disabled={busy || !request.trim()} onClick={() => submit()}>请主 Agent 评估</Button>
    </Flex>}
    {error && <Alert type="error" title={error} />}
  </section>;
}
