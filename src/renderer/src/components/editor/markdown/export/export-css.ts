// Export needs paper layouts without sticky chrome or hover affordances; keep it independent of live app styles.
export const EXPORT_CSS = `
* { box-sizing: border-box; }

html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial,
    sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  font-size: 14px;
  line-height: 1.6;
}

.loom-export-root {
  padding: 0;
  max-width: 100%;
}

.loom-export-root h1,
.loom-export-root h2,
.loom-export-root h3,
.loom-export-root h4,
.loom-export-root h5,
.loom-export-root h6 {
  font-weight: 600;
  line-height: 1.25;
  margin-top: 1.5em;
  margin-bottom: 0.5em;
}

.loom-export-root h1 { font-size: 1.9em; }
.loom-export-root h2 { font-size: 1.5em; }
.loom-export-root h3 { font-size: 1.25em; }
.loom-export-root h4 { font-size: 1em; }

.loom-export-root p,
.loom-export-root blockquote,
.loom-export-root ul,
.loom-export-root ol,
.loom-export-root pre,
.loom-export-root table {
  margin-top: 0;
  margin-bottom: 1em;
}

.loom-export-root a {
  color: #0969da;
  text-decoration: underline;
}

.loom-export-root blockquote {
  padding: 0 1em;
  color: #57606a;
  border-left: 0.25em solid #d0d7de;
}

.loom-export-root [data-callout] {
  margin: 0 0 1em;
  padding: 0 1em;
  border-left: 0.25em solid var(--callout);
}

.loom-export-root [data-callout] > :first-child {
  display: flex;
  align-items: center;
  gap: 0.4em;
  margin-bottom: 0.25em;
  color: var(--callout);
  font-weight: 600;
}

.loom-export-root [data-callout] > :first-child svg { width: 1em; height: 1em; }

.loom-export-root [data-callout="note"] { --callout: #0969da; }
.loom-export-root [data-callout="tip"] { --callout: #1a7f37; }
.loom-export-root [data-callout="important"] { --callout: #8250df; }
.loom-export-root [data-callout="warning"] { --callout: #9a6700; }
.loom-export-root [data-callout="caution"] { --callout: #cf222e; }

.loom-export-root code,
.loom-export-root pre {
  font-family: "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 0.9em;
}

.loom-export-root code {
  background: #f6f8fa;
  padding: 0.2em 0.4em;
  border-radius: 4px;
}

.loom-export-root pre {
  background: #f6f8fa;
  padding: 12px 16px;
  border-radius: 6px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.loom-export-root pre code {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: inherit;
}

.loom-export-root table {
  border-collapse: collapse;
  width: 100%;
}

.loom-export-root th,
.loom-export-root td {
  border: 1px solid #d0d7de;
  padding: 6px 12px;
  text-align: left;
}

.loom-export-root th { background: #f6f8fa; }

.loom-export-root img,
.loom-export-root svg {
  max-width: 100%;
  height: auto;
}

.loom-export-root ul,
.loom-export-root ol { padding-left: 2em; }

.loom-export-root li { margin: 0.25em 0; }

.loom-export-root input[type="checkbox"] {
  margin-right: 0.4em;
}

.loom-export-root hr {
  border: 0;
  border-top: 1px solid #d0d7de;
  margin: 1.5em 0;
}

/* Why: the export subtree selection already excludes the big chrome (toolbar,
   search bar, etc.), but in-document affordances like the code-copy button
   and preview annotation controls can still leak. Hide the well-known
   offenders as a belt-and-suspenders defense on top of DOM scrubbing. */
.code-block-copy-btn,
.markdown-preview-search,
.markdown-annotation-controls,
.rich-markdown-toolbar,
[data-loom-export-hide] {
  display: none !important;
}

.code-block-wrapper { position: static !important; }

@media print {
  pre, code, table, img, svg { page-break-inside: avoid; }
  h1, h2, h3, h4, h5, h6 { page-break-after: avoid; }
}
`
