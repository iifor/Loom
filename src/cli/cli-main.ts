// General Loom CLI dispatcher, lazy-loaded by `src/cli/index.ts` so lightweight subcommands like
// `loom mcp stdio-bridge` never import command specs, host selectors, or environment stores.
import {
  findCommandSpec,
  isCommandGroup,
  normalizeCommandPositionals,
  parseArgs,
  resolveHelpPath,
  validateCommandAndFlags
} from './arguments/args'
import { specPaths } from './discovery/command-spec'
import { readLoomCliVersion } from './cli-version'
import { dispatch } from './dispatch/dispatch'
import { ignoresRemoteSelection } from './dispatch/remote-selection-scope'
import { getPresentNonBlankStringFlag } from './arguments/flags'
import { reportCliError } from './output/cli-error'
import { RuntimeClientError } from './runtime/connection/types'
import { cliErrorExitCode } from './output/cli-exit-code'
import { printHelp } from './discovery/help'
import type { RuntimeClient } from './runtime/client'
import { COMMAND_SPECS } from './specs'
import { resolveOrchestrationCliExecutable } from './orchestration/recovery/orchestration-recovery-command'
import { refuseConflictingSessionCallerFlags } from './orchestration/identity/session-caller-flags'
import {
  adoptSessionToolCaller,
  isInertAntigravityMcpConnect,
  tradeSessionToolToken
} from './runtime/session-tool-caller'
import { isLocalEnvironmentSelector } from './hosts/local-environment-selector'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

// Defer the runtime graph until after help and validation; await it to keep ctx.client synchronous.
async function loadRuntimeClientClass(): Promise<typeof RuntimeClient> {
  return (await import('./runtime/client.js')).RuntimeClient
}

export async function runCliMain(
  argv: string[],
  cwd: string,
  configureExecutable?: (commandPath: readonly string[]) => void
): Promise<void> {
  // Why: version audits use the bundled launcher; Electron intercepts direct binary version flags.
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
    const version = readLoomCliVersion()
    if (!version) {
      process.stderr.write('Could not determine the Loom version for this build.\n')
      process.exitCode = 1
      return
    }
    process.stdout.write(`${version}\n`)
    return
  }
  if (argv[0] === 'agent-teams-tmux') {
    configureExecutable?.(['agent-teams-tmux'])
    await runAgentTeamsTmuxShim(argv.slice(1))
    return
  }
  if (argv[0] === 'claude-teams') {
    if (argv.length === 2 && (argv[1] === '--help' || argv[1] === '-h')) {
      printHelp(COMMAND_SPECS, ['claude-teams'])
      return
    }
    await runClaudeTeams(argv.slice(1), cwd)
    return
  }
  // Why: tools that use loom as BROWSER run it with the URL as the only argument (#21956).
  const commandArgv =
    argv.length === 1 && /^https?:\/\//i.test(argv[0]) ? ['open-url', '--url', argv[0]] : argv
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(commandArgv, COMMAND_PATHS, COMMAND_SPECS)
  )
  const helpPath = resolveHelpPath(parsed)
  if (helpPath !== null) {
    printHelp(COMMAND_SPECS, helpPath)
    if (
      helpPath.length > 0 &&
      !findCommandSpec(COMMAND_SPECS, helpPath) &&
      !isCommandGroup(COMMAND_SPECS, helpPath)
    ) {
      process.exitCode = 1
    }
    return
  }
  if (parsed.commandPath.length === 0) {
    printHelp(COMMAND_SPECS, [])
    return
  }
  if (
    parsed.flags.size === 0 &&
    !findCommandSpec(COMMAND_SPECS, parsed.commandPath) &&
    isCommandGroup(COMMAND_SPECS, parsed.commandPath)
  ) {
    printHelp(COMMAND_SPECS, parsed.commandPath)
    return
  }
  const json = parsed.flags.has('json')

  try {
    // Report invalid commands before runtime lookup can mask them with connection errors.
    validateCommandAndFlags(COMMAND_SPECS, parsed)
    if (isInertAntigravityMcpConnect(parsed.commandPath, parsed.flags, process.env)) {
      const { serveNoTools } = await import('../main/mcp-servers/agent-files/mcp-connect-bridge.js')
      await serveNoTools(readLoomCliVersion() ?? '0.0.0')
      process.exitCode = 0
      return
    }
    configureExecutable?.(parsed.commandPath)
    const commandSpec = findCommandSpec(COMMAND_SPECS, parsed.commandPath)
    // A local client only: the token names a session on this host.
    await adoptSessionToolCaller(process.env, async (token) =>
      tradeSessionToolToken(
        new (await loadRuntimeClientClass())(undefined, undefined, null, null),
        token
      )
    )
    // Every client below uses the default profile; a foreign pane handle must not reach it.
    if (process.env.LOOM_TERMINAL_HANDLE) {
      const fence = await import('./runtime/connection/runtime-source-fence.js')
      fence.dropForeignTerminalHandle(process.env)
    }
    refuseConflictingSessionCallerFlags(commandSpec, parsed.flags)
    const environment = parsed.flags.get('environment')
    const host = parsed.flags.get('host')
    const pairingCode = getPresentNonBlankStringFlag(parsed.flags, 'pairing-code')
    if (
      pairingCode &&
      (ignoresRemoteSelection(parsed.commandPath) ||
        parsed.commandPath[0] === 'open' ||
        environment !== undefined ||
        host !== undefined)
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use --pairing-code only for a runtime command without another host selector.'
      )
    }
    if (
      parsed.flags.has('on') ||
      parsed.flags.has('parent-environment') ||
      (environment !== undefined && !isLocalEnvironmentSelector(environment)) ||
      (host !== undefined && !isLocalEnvironmentSelector(host))
    ) {
      throw new RuntimeClientError('invalid_argument', 'Loom only runs on this computer.')
    }
    const RuntimeClientClass = await loadRuntimeClientClass()
    let client: RuntimeClient | undefined
    await dispatch(parsed.commandPath, {
      flags: parsed.flags,
      // Why: local-only handlers must not resolve runtime metadata just to dispatch.
      get client() {
        client ??= new RuntimeClientClass(
          undefined,
          undefined,
          pairingCode ?? null,
          null,
          resolveOrchestrationCliExecutable(),
          argv
        )
        return client
      },
      cwd,
      json,
      rawArgs: argv
    })
  } catch (error) {
    const worktreeSelector = parsed.flags.get('worktree')
    const repoSelector = parsed.flags.get('repo')
    reportCliError(error, json, {
      commandPath: parsed.commandPath,
      ...(typeof worktreeSelector === 'string' ? { worktreeSelector } : {}),
      ...(typeof repoSelector === 'string' ? { repoSelector } : {}),
      conciseOrchestration: parsed.commandPath[0] === 'orchestration' && !parsed.flags.has('full')
    })
    process.exitCode = cliErrorExitCode(error, parsed.commandPath)
  }
}

export function runCliExecutable(argv: string[], cwd: string): Promise<void> {
  return runCliMain(argv, cwd)
}

async function runClaudeTeams(argv: string[], cwd: string): Promise<void> {
  try {
    // Forward Claude Code arguments verbatim so new flags work without Loom changes.
    const client = new (await loadRuntimeClientClass())(undefined, undefined, null, null)
    await dispatch(['claude-teams'], {
      flags: new Map(),
      client,
      cwd,
      json: false,
      rawArgs: argv
    })
  } catch (error) {
    reportCliError(error, false, { commandPath: ['claude-teams'] })
    process.exitCode = 1
  }
}

async function runAgentTeamsTmuxShim(argv: string[]): Promise<void> {
  try {
    const client = new (await loadRuntimeClientClass())(undefined, 10_000)
    const response = await client.call<{
      tmux: { stdout: string; stderr: string; exitCode: number }
    }>(
      'agentTeams.tmuxCompat',
      {
        teamId: process.env.LOOM_AGENT_TEAMS_TEAM_ID,
        token: process.env.LOOM_AGENT_TEAMS_TOKEN,
        envPane: process.env.TMUX_PANE,
        cwd: process.cwd(),
        argv
      },
      { timeoutMs: 10_000 }
    )
    process.stdout.write(response.result.tmux.stdout)
    process.stderr.write(response.result.tmux.stderr)
    process.exitCode = response.result.tmux.exitCode
  } catch (error) {
    reportCliError(error, false, { commandPath: ['agent-teams-tmux'] })
    process.exitCode = 1
  }
}
