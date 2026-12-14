import { describe, expect, it } from 'vitest'
import { SharedToolProcessSession, sharedToolProcessCaller } from './shared-tool-process-callers'
import { pinProviderRelayFront } from '../../../provider-relay/provider-relay-front-pins'

const SEALED = {
  PATH: '/usr/bin',
  LOOM_AGENT_SESSION_ID: 'chat-a',
  LOOM_TERMINAL_HANDLE: 'structworker_a',
  LOOM_BOT_TOOLS_TOKEN: 'bot-a-secret',
  LOOM_STRUCTURED_SESSION: '1',
  LOOM_USER_DATA_PATH: '/loom-data',
  LOOM_CLI_COMMAND: '/loom-data/cli/bin/loom',
  LOOM_ENVIRONMENT: ''
}

function launched(sealed = SEALED) {
  const writes: Record<string, string | null>[] = []
  const withdrawn: string[] = []
  const session = SharedToolProcessSession.forLaunch(
    {
      sharedToolProcess: {
        publishSessionEnv: async ({ providerSessionId, values }) => {
          writes.push({ ...values })
          return async () => {
            withdrawn.push(providerSessionId)
          }
        }
      }
    },
    sealed
  )!
  return { session, writes, withdrawn }
}

describe('SharedToolProcessSession', () => {
  it('gives tools only a token, which names its chat until the chat ends', async () => {
    const { session, writes, withdrawn } = launched()
    await session.publishFor({ link: { handle: { nativeId: 'hermes-1' } } })
    const tools = writes[0]
    // The shared process's own copy of any chat's identity is unset, and none reaches it.
    expect(tools).toMatchObject({
      LOOM_AGENT_SESSION_ID: null,
      LOOM_TERMINAL_HANDLE: null,
      LOOM_BOT_TOOLS_TOKEN: null,
      LOOM_STRUCTURED_SESSION: '1',
      LOOM_USER_DATA_PATH: '/loom-data',
      LOOM_CLI_COMMAND: '/loom-data/cli/bin/loom',
      LOOM_ENVIRONMENT: ''
    })
    expect(Object.values(tools)).not.toContain('bot-a-secret')
    expect(tools.PATH).toBeUndefined()
    const token = tools.LOOM_AGENT_SESSION_TOOL_TOKEN!
    expect(sharedToolProcessCaller(token)).toEqual({
      LOOM_AGENT_SESSION_ID: 'chat-a',
      LOOM_TERMINAL_HANDLE: 'structworker_a',
      LOOM_BOT_TOOLS_TOKEN: 'bot-a-secret'
    })
    expect(sharedToolProcessCaller(`${token}x`)).toBeNull()

    session.end()
    expect(sharedToolProcessCaller(token)).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(withdrawn).toEqual(['hermes-1'])
  })

  it('withdraws a publish that lands after the chat ended', async () => {
    const { session, withdrawn } = launched()
    const publish = session.publishFor({ link: { handle: { nativeId: 'hermes-1' } } })
    session.end()
    await publish
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(withdrawn).toEqual(['hermes-1'])
  })

  it('keeps an earlier overlapping launch caller until that launch ends', async () => {
    const firstSealed = { ...SEALED, LOOM_AGENT_SESSION_SPAWN_TOKEN: 'spawn-1' }
    const secondSealed = { ...SEALED, LOOM_AGENT_SESSION_SPAWN_TOKEN: 'spawn-2' }
    const first = launched(firstSealed)
    const second = launched(secondSealed)
    await first.session.publishFor({ link: { handle: { nativeId: 'first' } } })
    await second.session.publishFor({ link: { handle: { nativeId: 'second' } } })
    pinProviderRelayFront({ chatKey: 'chat-a', spawnToken: 'spawn-1' }, 'daemon-a')
    expect(first.session.keepWith('chat-a', 'owner')).toBe(true)
    first.session.started()
    pinProviderRelayFront({ chatKey: 'chat-a', spawnToken: 'spawn-2' }, 'daemon-b')
    expect(second.session.keepWith('chat-a', 'owner')).toBe(true)
    second.session.started()
    const firstToken = first.writes[0].LOOM_AGENT_SESSION_TOOL_TOKEN!
    expect(sharedToolProcessCaller(firstToken)).toMatchObject({
      LOOM_AGENT_SESSION_ID: 'chat-a'
    })
    first.session.end()
    expect(sharedToolProcessCaller(firstToken)).toBeNull()
    second.session.end()
  })
})
