import { describe, expect, it } from 'vitest'
import { parsePipelineBriefs } from './pipeline-brief'

const brief = (changes: Record<string, unknown> = {}) => ({
  title: '修复手机端提交',
  kinds: ['code'],
  goal: '手机用户能提交反馈',
  evidence: [1],
  scope: ['修复提交按钮'],
  acceptance: ['375px 下可提交'],
  priority: 'high',
  priorityReason: '多人反馈',
  ...changes
})
const reply = (body: unknown) =>
  `结论如下。\n\n\`\`\`loom-briefs\n${typeof body === 'string' ? body : JSON.stringify(body, null, 2)}\n\`\`\`\n\nEND DISCUSSION`
const known = { materials: new Set([1, 2]), revisable: new Set([7]) }
const errorsOf = (body: unknown) => {
  const parsed = parsePipelineBriefs(reply(body), known)
  return parsed.ok ? [] : parsed.errors
}

describe('parsePipelineBriefs', () => {
  it('reads a full block, and the last one when the moderator corrects itself', () => {
    const first = reply({ briefs: [brief({ title: '旧的' })] })
    const parsed = parsePipelineBriefs(`${first}\n${reply({ briefs: [brief()] })}`, known)
    expect(parsed.ok && parsed.briefs.map((entry) => entry.title)).toEqual(['修复手机端提交'])
  })

  it('refuses a brief resting on material this round never showed, or on none', () => {
    expect(errorsOf({ briefs: [brief({ evidence: [1, 9] })] })).toEqual([
      'briefs.0.evidence: there is no material #9 in this round.'
    ])
    expect(errorsOf({ briefs: [brief({ evidence: [] })] })).toEqual([
      'briefs.0.evidence: cite at least one material number.'
    ])
  })

  it('rewrites only briefs still open, each once', () => {
    expect(errorsOf({ briefs: [brief({ revises: 7, evidence: [] })] })).toEqual([])
    expect(errorsOf({ briefs: [brief({ revises: 3 })] })).toHaveLength(1)
    expect(errorsOf({ briefs: [brief({ revises: 7 }), brief({ revises: 7 })] })).toHaveLength(1)
  })

  it('refuses a missing, unclosed, broken or unexplained empty block', () => {
    expect(parsePipelineBriefs('没有代码块', known).ok).toBe(false)
    expect(parsePipelineBriefs('```loom-briefs\n{"briefs": []', known).ok).toBe(false)
    expect(errorsOf('{ not json')).toHaveLength(1)
    expect(errorsOf({ briefs: [] })).toEqual(['reason: say why there are no briefs.'])
    expect(errorsOf({ briefs: [], reason: '都是重复反馈' })).toEqual([])
    expect(errorsOf({ briefs: [brief({ dependsOn: [1] })] })).toHaveLength(1)
    const waiting = [
      brief({ dependsOn: [2] }),
      brief({ dependsOn: [1] }),
      brief({ dependsOn: [1] })
    ]
    expect(errorsOf({ briefs: waiting })).toHaveLength(2)
  })
})
