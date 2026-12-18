const OPEN_LINE = /^<loom_collaboration(?: flow="([^"\r\n]*)")?>\r?\n/
const CLOSE_TAG = '</loom_collaboration>'
const ESCAPED_CLOSE_TAG = '<\\/loom_collaboration>'

/** Wraps coordinator instructions and workflow ahead of the user's request so the chat UI can hide the preamble. */
export function wrapCollaborationCoordinatorPrompt(
  flowName: string,
  preamble: string,
  request: string
): string {
  const safeFlow = flowName
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .trim()
  const open = safeFlow ? `<loom_collaboration flow="${safeFlow}">` : '<loom_collaboration>'
  const safePreamble = preamble.trim().replaceAll(CLOSE_TAG, ESCAPED_CLOSE_TAG)
  return `${open}\n${safePreamble}\n${CLOSE_TAG}\n\n${request.trim()}`
}

/** Extracts the user's request and flow name from a collaboration prompt; null for ordinary messages. */
export function parseCollaborationCoordinatorPrompt(
  text: string
): { flowName: string | null; request: string } | null {
  if (!text.startsWith('<loom_collaboration')) {
    return null
  }
  const open = OPEN_LINE.exec(text)
  if (!open) {
    return null
  }
  const closeAt = text.indexOf(`\n${CLOSE_TAG}`, open[0].length)
  if (closeAt === -1) {
    return null
  }
  const afterClose = text.slice(closeAt + 1 + CLOSE_TAG.length)
  if (afterClose.length > 0 && afterClose[0] !== '\n' && afterClose[0] !== '\r') {
    return null
  }
  return {
    flowName: open[1]?.trim() || null,
    request: afterClose.replace(/^(?:\r?\n){1,2}/, '')
  }
}
