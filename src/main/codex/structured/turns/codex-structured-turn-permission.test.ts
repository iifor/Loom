import { describe, expect, it } from 'vitest'
import { admitCodexTurnPermission, codexTurnPermission } from './codex-structured-turn-permission'

describe('codexTurnPermission', () => {
  // A managed policy that allows only auto_review rejects an explicit `user` reviewer on turn/start.
  it('leaves the reviewer to Codex in Full access', () => {
    const connection = { request: async () => ({}) }
    expect(codexTurnPermission({ connection }, 'full-access')).toEqual({
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'dangerFullAccess' }
    })
  })

  it('keeps a read-only session read-only when its chat is set to Full access', async () => {
    const sent: unknown[] = []
    await admitCodexTurnPermission(
      { connection: { request: async () => ({}) }, readOnly: 'look-around' },
      async (enqueue) => enqueue('full-access', false),
      (permission) => {
        sent.push(permission)
        return { kind: 'sent', response: Promise.resolve() }
      }
    )
    expect(sent).toEqual([
      {
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandboxPolicy: { type: 'readOnly' }
      }
    ])
  })
})
