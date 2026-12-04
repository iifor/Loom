import { useMemo } from 'react';
import type { BytemdPlugin } from 'bytemd';
import { Editor } from '@bytemd/react';
import gfm from '@bytemd/plugin-gfm';
import gfmChinese from '@bytemd/plugin-gfm/locales/zh_Hans.json';
import chinese from 'bytemd/locales/zh_Hans.json';
import 'bytemd/dist/index.css';
import './markdown-editor.css';

const gfmPlugin = gfm({locale:gfmChinese});

export default function MarkdownEditor({value, onChange, disabled, label, placeholder, inputId}: {
  value:string; onChange:(body:string)=>void; disabled:boolean; label:string; placeholder:string; inputId?:string;
}) {
  const editorConfig = useMemo(() => ({screenReaderLabel:label, tabSize:2}), [label]);
  const plugins = useMemo<BytemdPlugin[]>(() => inputId ? [
    gfmPlugin, {editorEffect:({editor})=>{ editor.getInputField().id = inputId; }},
  ] : [gfmPlugin], [inputId]);
  return <div className="markdown-editor" inert={disabled} onClick={event=>{
    const link = (event.target as Element).closest<HTMLAnchorElement>('.bytemd-preview a[href]');
    if (link && !link.getAttribute('href')?.startsWith('#')) {
      event.preventDefault();
      void navigator.clipboard.writeText(link.href);
    }
  }}>
    <Editor value={value} onChange={onChange} plugins={plugins} locale={chinese}
      editorConfig={editorConfig} mode="auto" previewDebounce={150} placeholder={placeholder}/>
  </div>;
}
