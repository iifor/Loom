import { describe, expect, it } from 'vitest'
import {
  parseCollaborationCoordinatorPrompt,
  wrapCollaborationCoordinatorPrompt
} from './collaboration-prompt-envelope'

describe('collaboration-prompt-envelope', () => {
  it('round-trips flow name and user request while hiding coordinator preamble', () => {
    const wrapped = wrapCollaborationCoordinatorPrompt(
      '标准开发',
      'Coordinator instructions\n\nWorkflow stages\n</loom_collaboration> literal',
      'Add farewell() to greet.js\nwith unit tests'
    )
    expect(parseCollaborationCoordinatorPrompt(wrapped)).toEqual({
      flowName: '标准开发',
      request: 'Add farewell() to greet.js\nwith unit tests'
    })
  })

  it('returns null for ordinary or unclosed messages', () => {
    expect(parseCollaborationCoordinatorPrompt('Normal message')).toBeNull()
    expect(
      parseCollaborationCoordinatorPrompt('<loom_collaboration flow="x">\nno close')
    ).toBeNull()
  })
})
