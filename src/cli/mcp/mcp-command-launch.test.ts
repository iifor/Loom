import { describe, expect, it } from 'vitest'
import { prepareMcpCommandLaunch } from './mcp-command-launch'

describe('prepareMcpCommandLaunch LOOM_USER_DATA_PATH boundary', () => {
  it('preserves LOOM_USER_DATA_PATH only for opted-in structured-session launches', () => {
    const server = { command: process.execPath, args: ['server.js'], env: {} }
    const sealedBase = {
      LOOM_STRUCTURED_SESSION: '1',
      LOOM_AGENT_SESSION_ID: 'chat-1',
      LOOM_USER_DATA_PATH: '/custom/loom-profile',
      ELECTRON_RUN_AS_NODE: '1',
      LOOM_MCP_STDIO_TARGET: '{"command":"node"}'
    }

    const bridged = prepareMcpCommandLaunch(server, process.cwd(), {
      platform: 'linux',
      baseEnv: sealedBase,
      preserveUserDataPath: true
    })
    expect(bridged.env.LOOM_USER_DATA_PATH).toBe('/custom/loom-profile')
    expect(bridged.env.LOOM_AGENT_SESSION_ID).toBe('chat-1')
    expect(bridged.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bridged.env.LOOM_MCP_STDIO_TARGET).toBeUndefined()

    // Default callers (loom mcp connect / exec) and non-structured shells still strip it.
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), { platform: 'linux', baseEnv: sealedBase }).env
        .LOOM_USER_DATA_PATH
    ).toBeUndefined()
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), {
        platform: 'linux',
        baseEnv: { LOOM_USER_DATA_PATH: '/custom/loom-profile', LOOM_STRUCTURED_SESSION: '' },
        preserveUserDataPath: true
      }).env.LOOM_USER_DATA_PATH
    ).toBeUndefined()
  })

  it('matches structured marker and LOOM_USER_DATA_PATH case-insensitively on Windows', () => {
    const server = { command: 'C:\\node\\node.exe', args: ['server.js'], env: {} }
    const winBase = {
      loom_structured_session: '1',
      loom_user_data_path: 'C:\\Users\\alice\\AppData\\Roaming\\loom-dev',
      loom_mcp_stdio_target_0: 'chunk'
    }

    const kept = prepareMcpCommandLaunch(server, 'C:\\work', {
      platform: 'win32',
      baseEnv: winBase,
      preserveUserDataPath: true
    })
    expect(kept.env.loom_user_data_path).toBe('C:\\Users\\alice\\AppData\\Roaming\\loom-dev')
    expect(kept.env.loom_mcp_stdio_target_0).toBeUndefined()

    const overridden = prepareMcpCommandLaunch(
      { ...server, env: { LOOM_USER_DATA_PATH: 'C:\\explicit\\profile' } },
      'C:\\work',
      { platform: 'win32', baseEnv: winBase, preserveUserDataPath: true }
    )
    expect(overridden.env.LOOM_USER_DATA_PATH).toBe('C:\\explicit\\profile')
    expect(overridden.env.loom_user_data_path).toBeUndefined()
  })
})
