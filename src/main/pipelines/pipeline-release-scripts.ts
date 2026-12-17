// The scripts a release runs: which may take part at which step, and only the trusted content of each.
import type * as z from 'zod'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { errorMessage } from '../../shared/errors/error-message'
import type {
  PipelineCapability,
  PipelineCapabilityManifest
} from '../../shared/pipelines/pipeline-capability'
import type {
  PipelineReleaseConfig,
  PipelineReleaseStep
} from '../../shared/pipelines/pipeline-release'
import {
  PipelineStageError,
  requireCapabilityParams,
  type PipelineCollector
} from './pipeline-collector'
import { redactCredentials } from './pipeline-credentials'
import { runPipelineScript } from './pipeline-script-run'

export type PipelineReleaseScriptStep = 'check' | 'deploy' | 'rollback' | 'verify'
type Found = PipelineCapability & { manifest: PipelineCapabilityManifest; hash: string }

function mayTakePart(
  manifest: PipelineCapabilityManifest,
  step: PipelineReleaseScriptStep
): boolean {
  const { kind, stages, command, effect, credentials } = manifest
  if (!stages.includes('release') || (kind === 'script' && !command)) {
    return false
  }
  return step === 'deploy' || step === 'rollback'
    ? kind === 'script' && effect === 'live'
    : effect === 'read' && credentials.length === 0 && (kind === 'script' || step === 'verify')
}

export class PipelineReleaseScripts {
  constructor(private readonly collector: PipelineCollector) {}

  /** The capability, or why it can't do this step; `running` also wants it trusted as it is now. */
  async require(
    { capabilityId, params }: PipelineReleaseStep,
    step: PipelineReleaseScriptStep,
    running: boolean
  ): Promise<Found> {
    const found = await this.collector.capability(capabilityId)
    const { manifest, hash } = found
    const capability = manifest?.name ?? capabilityId
    if (!manifest || !hash) {
      throw new PipelineStageError(
        { code: 'pipelineCapabilityMissing', params: { capability } },
        found.error
      )
    }
    if (!mayTakePart(manifest, step)) {
      throw new BotFailureError('pipelineReleaseUnsupported', { capability })
    }
    requireCapabilityParams(manifest, params)
    if (running && !found.trusted) {
      throw new BotFailureError('pipelineCapabilityUntrusted', { capability })
    }
    return { ...found, manifest, hash }
  }

  async requireAll(config: PipelineReleaseConfig): Promise<void> {
    if (config.check) {
      await this.require(config.check, 'check', false)
    }
    await this.require(config.deploy, 'deploy', false)
    if (config.verify?.kind === 'capability') {
      await this.require(config.verify, 'verify', false)
    }
  }

  async credentials({ manifest }: Found): Promise<Record<string, string>> {
    const { values, missing } = await this.collector.credentials.values(
      manifest.id,
      manifest.credentials
    )
    if (missing) {
      throw new BotFailureError('pipelineCredentialMissing', {
        capability: manifest.name,
        name: missing
      })
    }
    return values
  }

  async canRollBack({ deploy }: PipelineReleaseConfig): Promise<boolean> {
    return Boolean((await this.collector.capability(deploy.capabilityId)).manifest?.rollback)
  }

  async run<T>(
    { capabilityId, params }: PipelineReleaseStep,
    step: PipelineReleaseScriptStep,
    input: Record<string, unknown>,
    output: z.ZodType<T>
  ): Promise<T> {
    const found = await this.require({ capabilityId, params }, step, true)
    const { manifest, folder } = found
    const command = step === 'rollback' ? manifest.rollback : manifest.command
    if (!command) {
      throw new BotFailureError('pipelineReleaseUnsupported', { capability: manifest.name })
    }
    const credentials =
      step === 'deploy' || step === 'rollback' ? await this.credentials(found) : {}
    try {
      const raw = await runPipelineScript(
        { folder, command, timeoutSeconds: manifest.timeoutSeconds },
        { version: 1, stage: 'release', step, params, ...input },
        credentials
      )
      const read = output.safeParse(redactCredentials(raw, credentials))
      if (!read.success) {
        const issue = read.error.issues[0]
        throw new Error(`${issue.path.join('.') || 'result'}: ${issue.message}`)
      }
      return read.data
    } catch (error) {
      // No `cause`: the original may hold a credential the script printed.
      throw new Error(redactCredentials(errorMessage(error), credentials))
    }
  }
}
