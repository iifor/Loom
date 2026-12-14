import { expect, it } from 'vitest'
import { subagentMessageText } from './native-chat-subagent-entry-detail'

it('drops the whole address of a link whose address contains parentheses', () => {
  expect(
    subagentMessageText(
      'Updated [page.tsx](app/(marketing)/page.tsx), see [Loom](https://en.wikipedia.org/wiki/Loom_(disambiguation)).'
    )
  ).toBe('Updated page.tsx, see Loom.')
})

it('drops a ~~~ fence line with its info string, like a ``` one', () => {
  expect(subagentMessageText('Run:\n~~~bash\npnpm test\n~~~')).toBe('Run:\n\npnpm test')
})
