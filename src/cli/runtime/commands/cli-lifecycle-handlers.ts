import { spawn } from 'node:child_process'
import type { CommandHandler } from '../../dispatch/dispatch'
import { formatCliStatus, formatCliStatus as formatStatus } from '../status/cli-status-format'
import { printResult } from '../../output/command-result-output'
import { RuntimeClientError } from '../connection/types'
import { stripElectronRunAsNode } from '../loom-app-executable'
import { resolveCliStatusCaller } from '../status/status-caller'
import { getPresentNonBlankStringFlag } from '../../arguments/flags'
import { getOptionalServeBind } from './serve-bind-flag'
import { getOptionalServePort } from './serve-port-flag'
import { getServeOptionValidationError } from '../../../shared/remote-runtime/serve-supervisor/serve-option-validation'
import { getServeSuperviseValidationError } from '../serve/supervision/serve-supervised-service'
import { serveLoomApp } from '../launch'
import { LOOMD_LOOPBACK_BIND_HOST } from '../../../shared/remote-runtime/loomd-lifecycle/loomd-bind-address'

function envRecord(): Record<string, string> {
  // Inherited ELECTRON_RUN_AS_NODE would force nested Electron children into plain Node mode.
  const env = stripElectronRunAsNode(process.env)
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
}

function withTeammateModeAuto(args: string[]): string[] {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--teammate-mode' || arg.startsWith('--teammate-mode=')) {
      return args
    }
  }
  return ['--teammate-mode', 'auto', ...args]
}

async function runClaudeAgentTeams(env: Record<string, string>, args: string[]): Promise<number> {
  return await new Promise((resolve, reject) => {
    const child = spawn('claude', withTeammateModeAuto(args), {
      stdio: 'inherit',
      env
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (typeof code === 'number') {
        resolve(code)
        return
      }
      resolve(signal ? 1 : 0)
    })
  })
}

export const CORE_HANDLERS: Record<string, CommandHandler> = {
  'claude-teams': async ({ client, rawArgs }) => {
    if (process.platform === 'win32') {
      throw new RuntimeClientError(
        'unsupported_platform',
        'Claude Agent Teams native panes are not supported on Windows.'
      )
    }
    const paneKey = process.env.LOOM_PANE_KEY
    if (!paneKey) {
      throw new RuntimeClientError(
        'invalid_environment',
        'loom claude-teams must be run inside a Loom terminal.'
      )
    }
    const inheritedEnv = envRecord()
    const response = await client.call<{
      launch: { env: Record<string, string>; envToDelete?: string[] }
    }>('agentTeams.prepareLaunch', {
      paneKey,
      env: inheritedEnv,
      prepareAuth: true
    })
    for (const key of response.result.launch.envToDelete ?? []) {
      delete inheritedEnv[key]
    }
    process.exitCode = await runClaudeAgentTeams(
      {
        ...inheritedEnv,
        ...response.result.launch.env
      },
      rawArgs ?? []
    )
  },
  open: async ({ client, json }) => {
    const result = await client.openLoom()
    printResult(result, json, formatCliStatus)
  },
  serve: async ({ flags, json }) => {
    const options = {
      json,
      bind: getOptionalServeBind(flags) ?? LOOMD_LOOPBACK_BIND_HOST,
      port: getOptionalServePort(flags),
      pairingAddress: getPresentNonBlankStringFlag(flags, 'pairing-address'),
      projectRoot: getPresentNonBlankStringFlag(flags, 'project-root'),
      noPairing: flags.get('no-pairing') === true,
      grantDesktopControl: flags.get('grant-desktop-control') === true,
      allowPublic: flags.get('allow-public') === true,
      refusePublic: flags.get('refuse-public') === true,
      recipeJson: flags.get('recipe-json') === true,
      supervise: flags.get('supervise') === true,
      force: flags.get('force') === true
    }
    const error =
      getServeOptionValidationError(options) ?? getServeSuperviseValidationError(options)
    if (error) {
      throw new RuntimeClientError('invalid_argument', error)
    }
    process.exitCode = await serveLoomApp(options)
  },
  status: async ({ client, json }) => {
    const result = await client.getCliStatus()
    if (!json && !result.result.runtime.reachable) {
      process.exitCode = 1
    }
    const caller = result.result.runtime.reachable
      ? await resolveCliStatusCaller(client)
      : undefined
    printResult(
      caller === undefined ? result : { ...result, result: { ...result.result, caller } },
      json,
      formatStatus
    )
  }
}
