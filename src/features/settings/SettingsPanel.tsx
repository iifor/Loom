import { useContext, useEffect, useId, useState } from 'react';
import { Alert, Button, Form, InputNumber, Popconfirm, Spin } from 'antd';
import { CheckIcon, DesktopIcon } from '@phosphor-icons/react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { AgentList } from '../agent/AgentList';

import { SettingsContext, type Settings } from './useWorkbenchSettings';
import './settings.css';

type SettingsDraft = Omit<Settings, 'parallelWorkers' | 'stepTimeoutMinutes'> & { parallelWorkers: number | null; stepTimeoutMinutes: number | null };

export function SettingsPanel({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const settings = useContext(SettingsContext)!;
  const [draft, setDraft] = useState<SettingsDraft>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const fieldId = useId();
  const limitId = fieldId + '-limit';
  const timeoutId = fieldId + '-timeout';
  const value = draft ?? settings.value;
  const busy = settings.loading || saving;
  const dirty = !!draft && (draft.defaultWorker !== settings.value?.defaultWorker
    || draft.parallelWorkers !== settings.value?.parallelWorkers
    || draft.stepTimeoutMinutes !== settings.value?.stepTimeoutMinutes);
  const limit = value?.parallelWorkers;
  const validLimit = typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 8;
  const timeout = value?.stepTimeoutMinutes;
  const validTimeout = typeof timeout === 'number' && Number.isInteger(timeout) && timeout >= 1 && timeout <= 240;

  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  function change(patch: Partial<Pick<SettingsDraft, 'defaultWorker' | 'parallelWorkers' | 'stepTimeoutMinutes'>>) {
    if (!value) return;
    setDraft({ ...value, ...patch });
    setError('');
    setSaved(false);
  }

  function discard() {
    setDraft(undefined);
    setError('');
    setSaved(false);
  }

  async function reload() {
    if (busy) return;
    setError('');
    setSaved(false);
    if (await settings.reload()) discard();
  }

  async function save() {
    if (busy || !dirty || !draft || !validLimit || !validTimeout) return;
    setSaving(true);
    setError('');
    try {
      settings.acceptSaved(await invoke<Settings>('save_workbench_settings', { value: { ...draft, parallelWorkers: limit, stepTimeoutMinutes: timeout } }));
      setDraft(undefined);
      setSaved(true);
    } catch (e) {
      setError(typeof e === 'string' ? e : '设置保存失败');
    } finally {
      setSaving(false);
    }
  }

  // The page renders the form until the first read lands, so a reload is only offered where it answers an error.
  const reloadButton = <Button size="small" htmlType="button" disabled={saving} loading={settings.loading} onClick={dirty ? undefined : reload}>重新载入</Button>;
  const failure = error || settings.error;

  if (!isTauri()) return <section className="settings-pane settings-unavailable" aria-label="设置">
    <DesktopIcon size={32} aria-hidden="true"/><p>在桌面应用中查看本机 Agent 与执行设置</p>
  </section>;
  return <section className="reading-pane settings-pane" aria-label="设置">
    {failure && <Alert showIcon type="error" title={failure} action={dirty ? <Popconfirm title="载入已保存的设置并放弃当前修改？" onConfirm={reload}
      okText="重新载入" cancelText="继续编辑">{reloadButton}</Popconfirm> : reloadButton}/>}
    {value ? <Form layout="vertical" className="settings-form" onFinish={save}>
      <AgentList defaultWorker={value.defaultWorker} disabled={busy} onDefault={defaultWorker => change({ defaultWorker })}/>
      <section className="settings-section" aria-labelledby={fieldId + '-run'}>
        <div className="settings-section-title"><h2 id={fieldId + '-run'}>执行</h2></div>
        <div className="settings-field">
          <div className="settings-copy">
            <label htmlFor={limitId}>并发步骤上限</label>
            <p id={limitId + '-hint'}>每次运行可并发 1–8 步。调低上限后，已启动的步骤会继续执行。</p>
          </div>
          <div className="settings-limit">
            <InputNumber<number> id={limitId} mode="spinner" min={1} max={8} precision={0} step={1}
              aria-describedby={limitId + '-hint'} aria-invalid={!validLimit} status={validLimit ? undefined : 'error'}
              value={limit} disabled={busy} onChange={parallelWorkers => change({ parallelWorkers })} />
            {!validLimit && <small role="alert">请输入 1–8 的整数</small>}
          </div>
        </div>
        <div className="settings-field">
          <div className="settings-copy">
            <label htmlFor={timeoutId}>单步超时（分钟）</label>
            <p id={timeoutId + '-hint'}>每个步骤最长执行 1–240 分钟，超时记为失败。已启动的步骤沿用启动时的设置。</p>
          </div>
          <div className="settings-limit">
            <InputNumber<number> id={timeoutId} mode="spinner" min={1} max={240} precision={0} step={5}
              aria-describedby={timeoutId + '-hint'} aria-invalid={!validTimeout} status={validTimeout ? undefined : 'error'}
              value={timeout} disabled={busy} onChange={stepTimeoutMinutes => change({ stepTimeoutMinutes })} />
            {!validTimeout && <small role="alert">请输入 1–240 的整数</small>}
          </div>
        </div>
      </section>
      <footer className="save-bar">
        <span className="save-status" role="status" data-saved={saved || undefined}>
          {saved && <CheckIcon size={14} aria-hidden="true" />}{saved ? '已保存' : dirty ? '有未保存的修改' : ''}
        </span>
        {dirty && <Button htmlType="button" type="text" disabled={busy} onClick={discard}>撤销修改</Button>}
        <Button htmlType="submit" type="primary" disabled={!dirty || !validLimit || !validTimeout || settings.loading} loading={saving}>保存设置</Button>
      </footer>
    </Form> : settings.loading && <Spin aria-label="正在读取本机设置" />}
  </section>;
}
