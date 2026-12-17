import { describe, expect, it } from 'vitest'
import { newBotGroupMemberSessionId } from '../../shared/bots/bot-group'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'

const call = (agentSessionId: string, method: string) => () =>
  assertLookAroundMayCall(
    { lookAround: { botOfLook: () => null, botOfTidyUp: () => null } },
    { method, orchestrationCompatibilityEvidence: { agentSessionId } },
    undefined
  )

describe('a read-only room', () => {
  it('refuses its members orchestration that starts work or sends mail', () => {
    const readOnly = newBotGroupMemberSessionId('1', true)
    expect(call(readOnly, 'orchestration.dispatch')).toThrow('can only read')
    expect(call(readOnly, 'orchestration.send')).toThrow('can only read')
    expect(call(newBotGroupMemberSessionId('1', false), 'orchestration.send')).not.toThrow()
  })
})
