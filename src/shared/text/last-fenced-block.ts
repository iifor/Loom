/** The last complete ```name block in `text`: an agent that corrects itself means the later one. */
export function lastFencedBlock(text: string, name: string): string | null {
  let open: string[] | null = null
  let last: string | null = null
  for (const line of text.split(/\r?\n/)) {
    if (open) {
      if (/^\s*```+\s*$/.test(line)) {
        last = open.join('\n')
        open = null
      } else {
        open.push(line)
      }
    } else if (/^\s*```/.test(line) && line.trim().replace(/^```+/, '').trim() === name) {
      open = []
    }
  }
  return last
}
