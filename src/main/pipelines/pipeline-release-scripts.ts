// The scripts a release runs: which may take part at which step, and only the trusted content of each.
import type * as z from 'zod'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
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
import { runCheckedPipelineScript } from './pipeline-script-run'

/** All but the last two belong to the one script that releases. */
export type PipelineReleaseScriptStep =
  | 'current'
  | 'prepare'
  | 'deploy'
  | 'rollback'
  | 'discard'
  | 'check'
  | 'verify'
type Found = PipelineCapability & { manifest: PipelineCapabilityManifest; hash: string }

function mayTakePart(
  manifest: PipelineCapabilityManifest,
  step: PipelineReleaseScriptStep
): boolean {
  const { kind, stages, command, effect, credentials } = manifest
  if (!stages.includes('release') || (kind === 'script' && !command)) {
    return false
  }
  return step !== 'check' && step !== 'verify'
    ? kind === 'script' && effect === 'live'
    : effect === 'read' && credentials.length === 0 && (kind === 'script' || step === 'verify')
}

function commandFor(
  manifest: PipelineCapabilityManifest,
  step: PipelineReleaseScriptStep
): readonly string[] | undefined {
  return step === 'check' || step === 'verify' || step === 'deploy'
    ? manifest.command
    : manifest[step]
}

/** Reading what is live also happens while the owner waits for their click to take. */
const CURRENT_TIMEOUT_SECONDS = 25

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

  credentials({ manifest }: Found): Promise<Record<string, string>> {
    return this.collector.credentialsFor(manifest)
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
    const command = commandFor(manifest, step)
    if (!command) {
      throw new BotFailureError('pipelineReleaseUnsupported', { capability: manifest.name })
    }
    const credentials = step === 'check' || step === 'verify' ? {} : await this.credentials(found)
    const timeoutSeconds =
      step === 'current'
        ? Math.min(CURRENT_TIMEOUT_SECONDS, manifest.timeoutSeconds)
        : manifest.timeoutSeconds
    return runCheckedPipelineScript(
      { folder, command, timeoutSeconds },
      { version: 1, stage: 'release', step, params, ...input },
      output,
      credentials
    )
  }
}
