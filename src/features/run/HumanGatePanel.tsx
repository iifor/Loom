import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Flex, Input } from 'antd';
import { GitDiffIcon } from '@phosphor-icons/react';
import { ipcErrorMessage, runApi } from '../../api';
import type { Run, Task } from './useTaskRuns';

interface PlanTargetFile {
  path: string;
  mode: 'modify' | 'create';
}

interface PlanItem {
  id: string;
  title: string;
  spec: string;
  target_files?: PlanTargetFile[];
  acceptance?: string[];
  verify_cmd?: string;
  needs?: string[];
}

interface PlanPayload {
  goal_summary?: string;
  constraints?: string[];
  items?: PlanItem[];
}

const routeLabels: Record<string, string> = {
  APPROVE: '通过并继续',
  REWORK: '打回重规划',
  STOP: '终止流程',
};

function findUpstreamPlan(run: Run, task: Task): PlanPayload | null {
  for (const depKey of [...task.needs].reverse()) {
    const dep = run.tasks.find(t => t.key === depKey && t.output_json);
    if (!dep?.output_json) continue;
    try {
      const parsed = JSON.parse(dep.output_json) as PlanPayload & { data?: PlanPayload };
      const payload = parsed.items?.length ? parsed : parsed.data?.items?.length ? parsed.data : null;
      if (payload?.items?.length) return payload;
    } catch {
      // Ignore malformed upstream JSON; human can still approve or rework.
    }
  }
  return null;
}

export function HumanGatePanel({
  directory,
  run,
  task,
  refresh,
  review,
}: {
  directory: string;
  run: Run;
  task: Task;
  refresh: () => void;
  review: (workspace: string, stepKey: string) => void;
}) {
  const plan = useMemo(() => findUpstreamPlan(run, task), [run, task]);
  const planSignature = useMemo(() => (plan ? JSON.stringify(plan) : ''), [plan]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => plan?.items?.map(i => i.id) ?? []);
  const [editingJson, setEditingJson] = useState(false);
  const [rawPlanJson, setRawPlanJson] = useState(() => (plan ? JSON.stringify(plan, null, 2) : ''));
  useEffect(() => {
    if (editingJson) return;
    setSelectedIds(plan?.items?.map(i => i.id) ?? []);
    setRawPlanJson(plan ? JSON.stringify(plan, null, 2) : '');
  }, [planSignature, editingJson, plan]);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const routes = task.routes?.length ? task.routes : ['APPROVE', 'REWORK'];
  const latestWorkspaceStep = useMemo(
    () =>
      [...run.tasks]
        .reverse()
        .find(t => t.state === 'succeeded' && t.workspace && t.step_kind !== 'human'),
    [run.tasks],
  );
  const completedSubtasks = useMemo(
    () => run.tasks.filter(t => t.parent_key && t.state === 'succeeded'),
    [run.tasks],
  );

  async function decide(status: string) {
    setError('');
    let overrideData: unknown = null;
    if (status === 'APPROVE' && plan?.items?.length) {
      if (editingJson) {
        try {
          const edited = JSON.parse(rawPlanJson) as PlanPayload;
          if (!edited.items?.length) {
            setError('子任务清单至少保留 1 项');
            return;
          }
          overrideData = edited;
        } catch {
          setError('清单 JSON 格式无效');
          return;
        }
      } else if (selectedIds.length !== plan.items.length) {
        const kept = plan.items.filter(item => selectedIds.includes(item.id));
        if (!kept.length) {
          setError('请至少保留 1 个子任务');
          return;
        }
        const keptSet = new Set(kept.map(i => i.id));
        overrideData = {
          ...plan,
          items: kept.map(i => ({
            ...i,
            needs: (i.needs ?? []).filter(dep => keptSet.has(dep)),
          })),
        };
      }
    }
    if (status !== 'APPROVE' && !feedback.trim()) {
      setError('打回或终止时请填写具体意见');
      return;
    }

    setBusy(status);
    try {
      await runApi.resolveHumanStep({
        directory,
        run: run.id,
        stepKey: task.key,
        status,
        feedback: feedback.trim() || null,
        data: overrideData,
      });
      refresh();
    } catch (e) {
      setError(ipcErrorMessage(e, '提交人工决策失败'));
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="human-gate" aria-label={'人工接管：' + task.key}>
      {plan?.items?.length ? (
        <div className="human-plan-review">
          {plan.goal_summary && <p className="human-plan-goal">{plan.goal_summary}</p>}
          <Flex justify="space-between" align="center" gap="small">
            <span className="context-line">
              子任务清单（{selectedIds.length} / {plan.items.length}）
            </span>
            <Button
              type="link"
              size="small"
              onClick={() => {
                if (!editingJson) setRawPlanJson(JSON.stringify(plan, null, 2));
                setEditingJson(v => !v);
              }}
            >
              {editingJson ? '返回列表' : '编辑 JSON'}
            </Button>
          </Flex>
          {editingJson ? (
            <Input.TextArea
              className="human-plan-json"
              autoSize={{ minRows: 6, maxRows: 16 }}
              value={rawPlanJson}
              onChange={e => setRawPlanJson(e.target.value)}
              disabled={!!busy}
            />
          ) : (
            <ul className="human-plan-list">
              {plan.items.map(item => (
                <li key={item.id}>
                  <Checkbox
                    checked={selectedIds.includes(item.id)}
                    disabled={!!busy}
                    onChange={e =>
                      setSelectedIds(prev =>
                        e.target.checked
                          ? [...prev, item.id]
                          : prev.filter(id => id !== item.id),
                      )
                    }
                  >
                    <strong>{item.id}</strong> {item.title}
                  </Checkbox>
                  <div className="human-plan-meta">{item.spec}</div>
                  {!!item.acceptance?.length && (
                    <div className="context-line">验收：{item.acceptance.join('；')}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="human-final-summary">
          {completedSubtasks.length > 0 && (
            <div className="context-line">已完成 {completedSubtasks.length} 个子任务步骤</div>
          )}
          {latestWorkspaceStep?.workspace && (
            <Button
              icon={<GitDiffIcon />}
              onClick={() => review(latestWorkspaceStep.workspace!, latestWorkspaceStep.key)}
            >
              查看最终代码改动
            </Button>
          )}
        </div>
      )}

      <Input.TextArea
        placeholder="补充说明或打回意见（打回时必填）"
        autoSize={{ minRows: 2, maxRows: 5 }}
        value={feedback}
        onChange={e => setFeedback(e.target.value)}
        disabled={!!busy}
      />

      {error && <Alert type="warning" showIcon title={error} />}

      <Flex gap="small" wrap>
        {routes.map(route => (
          <Button
            key={route}
            type={route === 'APPROVE' ? 'primary' : 'default'}
            danger={route === 'STOP'}
            loading={busy === route}
            disabled={!!busy && busy !== route}
            onClick={() => decide(route)}
          >
            {routeLabels[route] ?? route}
          </Button>
        ))}
      </Flex>
    </section>
  );
}
