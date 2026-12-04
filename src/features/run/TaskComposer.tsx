import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Alert, Button, Input, Tooltip } from 'antd';
import { FileIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { acceptedImages, draftImage, hasAttachments, hasContent, type DraftImage, type MessageDraft } from '../../shared/attachments';
import './run.css';

interface Props {
  label: string;
  placeholder: string;
  value: MessageDraft;
  busy: boolean;
  error: string;
  onChange: (value: MessageDraft) => void;
  onSend: () => void;
  leading?: ReactNode;
  settings?: ReactNode;
  children: ReactNode;
  autoFocus?: boolean;
}

function ImageChip({ image, busy, remove }: { image: DraftImage; busy: boolean; remove: () => void }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(image.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image.file]);
  return <li className="composer-image">
    {preview && <img src={preview} alt=""/>}
    <span title={image.file.name}>{image.file.name}</span>
    <Button type="text" size="small" icon={<XIcon aria-hidden="true"/>} disabled={busy}
      aria-label={'移除 ' + image.file.name} onClick={remove}/>
  </li>;
}

function FileChip({ path, busy, remove }: { path: string; busy: boolean; remove: () => void }) {
  const name = path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
  return <li className="composer-image">
    <span className="composer-file-icon"><FileIcon size={16} aria-hidden="true"/></span>
    <span title={path}>{name}</span>
    <Button type="text" size="small" icon={<XIcon aria-hidden="true"/>} disabled={busy}
      aria-label={'移除 ' + name} onClick={remove}/>
  </li>;
}

export function TaskComposer({ label, placeholder, value, busy, error, onChange, onSend, leading, settings, children, autoFocus }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const editor = useRef<ComponentRef<typeof Input.TextArea>>(null);
  const [imageError, setImageError] = useState('');
  function addImages(files: File[]) {
    if (busy || !files.length) return;
    const images = [...value.images];
    const errors: string[] = [];
    for (const file of files) {
      try { images.push(draftImage(file)); }
      catch (reason) { errors.push(file.name + '：' + (reason instanceof Error ? reason.message : '无法添加图片')); }
    }
    setImageError(errors.join('；'));
    if (images.length > value.images.length) onChange({ ...value, images });
    editor.current?.focus();
  }
  async function pickFiles() {
    if (busy) return;
    // The browser preview has no native dialog, so it can only attach images.
    if (!isTauri()) { picker.current?.click(); return; }
    const picked = await open({ multiple: true, directory: false, title: '添加附件' });
    const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []).filter(path => !value.files.includes(path));
    if (paths.length) onChange({ ...value, files: [...value.files, ...paths] });
    editor.current?.focus();
  }
  return <form className="composer task-composer" onSubmit={event => {
    event.preventDefault();
    if (!busy && hasContent(value)) onSend();
  }}>
    <span className="composer-frost" aria-hidden="true"/>
    {hasAttachments(value) && <ul className="composer-images" aria-label="附件">
      {value.images.map(image => <ImageChip key={image.id} image={image} busy={busy} remove={() => {
        onChange({ ...value, images: value.images.filter(item => item.id !== image.id) });
        setImageError('');
        editor.current?.focus();
      }}/>)}
      {value.files.map(path => <FileChip key={path} path={path} busy={busy} remove={() => {
        onChange({ ...value, files: value.files.filter(item => item !== path) });
        editor.current?.focus();
      }}/>)}
    </ul>}
    {imageError && <Alert type="warning" title={imageError} showIcon closable onClose={() => setImageError('')}/>}
    {error && <Alert type="warning" title={error} showIcon/>}
    <div className="composer-editor">
      <Input.TextArea ref={editor} aria-label={label} placeholder={placeholder} value={value.text} autoFocus={autoFocus} readOnly={busy}
        variant="borderless" classNames={{textarea:'task-prompt'}} autoSize={{minRows:1,maxRows:10}}
        onChange={event => onChange({ ...value, text: event.target.value })}
        onPaste={event => {
          const files = Array.from(event.clipboardData.files).filter(file =>
            file.type.startsWith('image/') || (!file.type && /\.(?:png|jpe?g|webp|gif)$/i.test(file.name)));
          const images = files.length ? files : Array.from(event.clipboardData.items)
            .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
            .map(item => item.getAsFile()).filter((file): file is File => !!file);
          if (!images.length || busy) return;
          event.preventDefault();
          addImages(images);
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.defaultPrevented) return;
          // WebKit can clear isComposing before the key used to confirm an IME candidate.
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form?.requestSubmit();
        }} />
    </div>
    <div className="composer-toolbar">
      <div className="composer-toolbar-start">
        <input ref={picker} hidden type="file" multiple accept={acceptedImages} onChange={event => {
          addImages(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}/>
        <Tooltip title="添加图片或文件，也可直接粘贴截图" trigger={['hover','focus']}>
          <Button type="text" aria-label="添加附件" icon={<PlusIcon aria-hidden="true"/>}
            disabled={busy} onClick={() => void pickFiles()}/>
        </Tooltip>
        {leading}
      </div>
      <div className="composer-toolbar-end">
        {settings}
        <div className="task-send-actions">{children}</div>
      </div>
    </div>
  </form>;
}
