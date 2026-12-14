import { overlayEnvironmentVariables } from '../../shell/launch/environment-overlay'

export const CLAUDE_ENTRYPOINT_ENV = 'CLAUDE_CODE_ENTRYPOINT'
const LOOM_CLAUDE_CHAT_ENTRYPOINT = 'loom'

/** Only structured chats own this identity; other Claude processes retain their CLI default. */
export function withLoomClaudeChatEntrypoint(
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform
): Record<string, string> {
  return overlayEnvironmentVariables(
    env,
    { [CLAUDE_ENTRYPOINT_ENV]: LOOM_CLAUDE_CHAT_ENTRYPOINT },
    platform
  )
}
