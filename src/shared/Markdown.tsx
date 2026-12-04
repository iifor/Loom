import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { Typography } from 'antd';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import './markdown.css';

interface HastNode { type: string; value?: string; children?: HastNode[] }
// Highlighting splits code into spans, so the copy button reads the plain text back from the syntax tree.
const textOf = (node?: HastNode): string => node?.value ?? node?.children?.map(textOf).join('') ?? '';

function CodeBlock({ language, text, children }: { language: string; text: string; children: ReactNode }) {
  return <div className="markdown-code">
    <div className="markdown-code-bar">
      <span>{language || '代码'}</span>
      <Typography.Text copyable={{text, tooltips:['复制代码', '已复制'],
        icon:[<CopyIcon key="copy" size={14} aria-hidden="true"/>, <CheckIcon key="done" size={14} weight="bold" aria-hidden="true"/>]}}/>
    </div>
    <pre>{children}</pre>
  </div>;
}

const components: Components = {
  pre({ node, children }) {
    const code = Children.toArray(children).find(isValidElement) as ReactElement<{ className?: string }> | undefined;
    const language = /language-([\w+#-]+)/.exec(code?.props.className ?? '')?.[1] ?? '';
    return <CodeBlock language={language} text={textOf(node as HastNode).replace(/\n$/, '')}>{children}</CodeBlock>;
  },
  // Following a link would navigate the app's own window away, so a link copies its address instead.
  a({ href, children }) {
    return <a href={href} title={href ? '点击复制链接：' + href : undefined}
      onClick={event => { event.preventDefault(); if (href) void navigator.clipboard.writeText(href); }}>{children}</a>;
  },
};

export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={className ? 'markdown ' + className : 'markdown'}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={components}>
      {text}
    </ReactMarkdown>
  </div>;
}
