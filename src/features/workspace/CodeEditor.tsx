import { useEffect, useRef } from 'react';
import type { FileDocument } from './FilesPanel';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/rust/rust.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/shell/shell.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/html/html.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/css/css.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/go/go.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/java/java.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/sql/sql.contribution.js';
import 'monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import { palettes } from '../../theme/palettes';
import { useWorkbenchTheme } from '../../theme/WorkbenchTheme';
import './tools.css';

self.MonacoEnvironment = {getWorker: () => new EditorWorker()};
const basename=(path:string)=>path.split('/').at(-1)!;

export default function CodeEditor({doc,change,readOnly,wrap,prose,ariaLabel="代码编辑器"}: {doc:FileDocument; change:(text:string)=>void; readOnly?:boolean; wrap?:boolean; prose?:boolean; ariaLabel?:string}) {
  const { id } = useWorkbenchTheme();
  const host=useRef<HTMLDivElement>(null);
  const changeRef=useRef(change); changeRef.current=change;
  useEffect(()=>{
    const uri=monaco.Uri.from({scheme:'inmemory',authority:crypto.randomUUID(),path:'/'+doc.path});
    const ext='.'+basename(doc.path).split('.').at(-1);
    const language=monaco.languages.getLanguages().find(l=>l.extensions?.includes(ext) || l.filenames?.includes(basename(doc.path)))?.id ?? 'plaintext';
    const model=monaco.editor.createModel(doc.text,language,uri);
    const style = getComputedStyle(host.current!);
    const writingOptions: monaco.editor.IStandaloneEditorConstructionOptions = prose ? {
      fontFamily:style.fontFamily, fontSize:parseFloat(style.fontSize), lineHeight:parseFloat(style.lineHeight),
      lineNumbers:'off', glyphMargin:false, folding:false, lineDecorationsWidth:0,
      renderLineHighlight:'none', renderWhitespace:'none', overviewRulerLanes:0, overviewRulerBorder:false,
      hideCursorInOverviewRuler:true, guides:{indentation:false}, wordBasedSuggestions:'off',
      scrollbar:{useShadows:false}, placeholder:'输入 Markdown 正文…',
    } : {};
    const editor=monaco.editor.create(host.current!,{model,automaticLayout:true,minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false,
      readOnly,ariaLabel,wordWrap:prose || (wrap ?? readOnly) ? 'on' : 'off', ...writingOptions});
    const listener=model.onDidChangeContent(()=>changeRef.current(model.getValue(undefined,true)));
    return ()=>{listener.dispose();editor.dispose();model.dispose();};
  },[doc.path,doc.version,readOnly,wrap,prose,ariaLabel]);
  useEffect(()=>{
    const p=palettes[id];
    const name='loom-'+id;
    monaco.editor.defineTheme(name,{base:p.mode==='dark'?'vs-dark':'vs',inherit:true,rules:[],colors:{
      'editor.background':p.surface,'editor.foreground':p.text,'editorLineNumber.foreground':p.tertiary,
      'editorCursor.foreground':p.primary.base,'editor.selectionBackground':p.primary.border,'editor.lineHighlightBackground':p.background,
    }});
    monaco.editor.setTheme(name);
  },[id,doc.path,doc.version]);
  return <div ref={host} className="code-host" aria-label={ariaLabel}/>;
}
