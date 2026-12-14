import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** Extra form lines precede payload@- and must end with ` ^`. */
export function buildWindowsAgentHookPostCommand(
  source: AgentHookSource | { delayedExpansion: AgentHookSource; stdinFile?: string },
  extraFormLines: readonly string[] = []
): string {
  const delayed = typeof source === 'object'
  const delimiter = delayed ? '!' : '%'
  const sourceName = delayed ? source.delayedExpansion : source
  const stdinPrefix = delayed && source.stdinFile ? `<"${source.stdinFile}" ` : ''
  const env = (name: string): string => `${delimiter}${name}${delimiter}`
  const invoke = (authArg: string): string =>
    [
      `  ${stdinPrefix}"${env('SystemRoot')}\\System32\\curl.exe" -sS -X POST "http://127.0.0.1:${env('LOOM_AGENT_HOOK_PORT')}/hook/${sourceName}" ^`,
      '    --connect-timeout 0.5 --max-time 1.5 ^',
      '    --noproxy "127.0.0.1" ^',
      '    -H "Content-Type: application/x-www-form-urlencoded" ^',
      `    ${authArg} ^`,
      `    --data-urlencode "paneKey=${env('LOOM_PANE_KEY')}" ^`,
      `    --data-urlencode "tabId=${env('LOOM_TAB_ID')}" ^`,
      `    --data-urlencode "launchToken=${env('LOOM_AGENT_LAUNCH_TOKEN')}" ^`,
      `    --data-urlencode "worktreeId=${env('LOOM_WORKTREE_ID')}" ^`,
      `    --data-urlencode "env=${env('LOOM_AGENT_HOOK_ENV')}" ^`,
      `    --data-urlencode "version=${env('LOOM_AGENT_HOOK_VERSION')}" ^`,
      ...extraFormLines.map((line) => `  ${line}`),
      '    --data-urlencode "payload@-" >nul 2>nul'
    ].join('\r\n')
  // Avoid PowerShell startup; qualify curl to prevent repo-local payload interception.
  return [
    'set "LOOM_HOOK_CURL_CFG="',
    `if defined LOOM_AGENT_HOOK_CURL_CONFIG if exist "${env('LOOM_AGENT_HOOK_CURL_CONFIG')}" set "LOOM_HOOK_CURL_CFG=${env('LOOM_AGENT_HOOK_CURL_CONFIG')}"`,
    'if defined LOOM_HOOK_CURL_CFG (',
    invoke(`-K "${env('LOOM_HOOK_CURL_CFG')}"`),
    ') else (',
    invoke(`-H "X-Loom-Agent-Hook-Token: ${env('LOOM_AGENT_HOOK_TOKEN')}"`),
    ')'
  ].join('\r\n')
}

// curl.exe avoids PowerShell startup and code-page corruption of UTF-8 payloads.
export function buildWindowsAgentHookCurlPostCommand(source: AgentHookSource): string {
  const invoke = (authArg: string): string =>
    [
      '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
      `"http://127.0.0.1:%LOOM_AGENT_HOOK_PORT%/hook/${source}"`,
      '--connect-timeout 0.5 --max-time 1.5 --noproxy "127.0.0.1"',
      '-H "Content-Type: application/x-www-form-urlencoded"',
      authArg,
      '--data-urlencode "paneKey=%LOOM_PANE_KEY%"',
      '--data-urlencode "tabId=%LOOM_TAB_ID%"',
      '--data-urlencode "launchToken=%LOOM_AGENT_LAUNCH_TOKEN%"',
      '--data-urlencode "worktreeId=%LOOM_WORKTREE_ID%"',
      '--data-urlencode "env=%LOOM_AGENT_HOOK_ENV%"',
      '--data-urlencode "version=%LOOM_AGENT_HOOK_VERSION%"',
      '--data-urlencode "payload@-"',
      '>nul 2>&1'
    ].join(' ')
  return [
    'set "LOOM_HOOK_CURL_CFG="',
    'if defined LOOM_AGENT_HOOK_CURL_CONFIG if exist "%LOOM_AGENT_HOOK_CURL_CONFIG%" set "LOOM_HOOK_CURL_CFG=%LOOM_AGENT_HOOK_CURL_CONFIG%"',
    'if defined LOOM_HOOK_CURL_CFG (',
    invoke('-K "%LOOM_HOOK_CURL_CFG%"'),
    ') else (',
    invoke('-H "X-Loom-Agent-Hook-Token: %LOOM_AGENT_HOOK_TOKEN%"'),
    ')'
  ].join('\r\n')
}
