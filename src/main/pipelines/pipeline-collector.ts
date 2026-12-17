// Runs the script a pipeline collects with: present, read-only, filled in, and trusted as it is now.
import {
  BotFailureError,
  botFailureEnglish,
  type BotFailure
} from '../../shared/bots/bot-failure-copy'
import {
  PipelineCollectOutput,
  type PipelineCapability,
  type PipelineCapabilityManifest
} from '../../shared/pipelines/pipeline-capability'
import type { PipelineCollectTrial, PipelineConfig } from '../../shared/pipelines/pipeline-records'
import { listPipelineCapabilities, readPipelineCapability } from './pipeline-capabilities'
import type { PipelineCredentials } from './pipeline-credentials'
import { runCheckedPipelineScript } from './pipeline-script-run'
import type { PipelineStore } from './pipeline-store'

/** A failure the round page names by code, with what the script or room said. */
export class PipelineStageError extends Error {
  constructor(
    readonly failure: BotFailure,
    readonly detail: string | null = null
  ) {
    super(botFailureEnglish(failure))
  }
}

export function requireCapabilityParams(
  manifest: PipelineCapabilityManifest,
  params: Record<string, string>
): void {
  const missing = manifest.params.find((param) => param.required && !params[param.name]?.trim())
  if (missing) {
    throw new BotFailureError('pipelineParamMissing', {
      capability: manifest.name,
      param: missing.label ?? missing.name
    })
  }
}

export class PipelineCollector {
  constructor(
    private readonly store: PipelineStore,
    private readonly capabilitiesRoot: string,
    readonly credentials: PipelineCredentials
  ) {}

  async setCredential(capabilityId: string, name: string, value: string | null): Promise<void> {
    const { manifest } = await this.capability(capabilityId)
    if (!manifest?.credentials.includes(name)) {
      throw new BotFailureError('pipelineReleaseUnsupported', {
        capability: manifest?.name ?? capabilityId
      })
    }
    await this.credentials.set(capabilityId, name, value)
  }

  /** Every value the manifest names, only for the trusted script about to run. */
  async credentialsFor(manifest: PipelineCapabilityManifest): Promise<Record<string, string>> {
    const { values, missing } = await this.credentials.values(manifest.id, manifest.credentials)
    if (missing) {
      throw new BotFailureError('pipelineCredentialMissing', {
        capability: manifest.name,
        name: missing
      })
    }
    return values
  }

  async capability(id: string): Promise<PipelineCapability> {
    const found = await readPipelineCapability(this.capabilitiesRoot, id, (name, hash) =>
      this.store.trusts(name, hash)
    )
    return { ...found, savedCredentials: await this.credentials.saved(id) }
  }

  async capabilities(): Promise<{ root: string; capabilities: PipelineCapability[] }> {
    const trusts = (name: string, hash: string) => this.store.trusts(name, hash)
    const listed = await listPipelineCapabilities(this.capabilitiesRoot, trusts)
    return {
      root: this.capabilitiesRoot,
      capabilities: await Promise.all(
        listed.map(async (entry) => ({
          ...entry,
          savedCredentials: entry.manifest ? await this.credentials.saved(entry.manifest.id) : []
        }))
      )
    }
  }

  /** Trusts exactly the content the owner was shown. */
  async trust(capabilityId: string, hash: string): Promise<void> {
    const found = await this.capability(capabilityId)
    if (found.hash !== hash) {
      throw new BotFailureError('pipelineCapabilityUntrusted', {
        capability: found.manifest?.name ?? capabilityId
      })
    }
    this.store.trust(capabilityId, hash)
  }

  /** The script, or why it can't collect; trust is only checked when it runs. */
  async requireCollector({
    capabilityId,
    params
  }: PipelineConfig['collect']): Promise<PipelineCapability> {
    const found = await this.capability(capabilityId)
    const { manifest } = found
    const capability = manifest?.name ?? capabilityId
    if (!manifest || !found.hash) {
      throw new PipelineStageError(
        { code: 'pipelineCapabilityMissing', params: { capability } },
        found.error
      )
    }
    if (
      manifest.kind !== 'script' ||
      !manifest.command ||
      manifest.effect !== 'read' ||
      !manifest.stages.includes('collect')
    ) {
      throw new BotFailureError('pipelineCapabilityUnsupported', { capability })
    }
    requireCapabilityParams(manifest, params)
    return found
  }

  /** What carrying a requirement out may use; trust is only checked when work starts. */
  async requireTools(ids: readonly string[], starting: boolean): Promise<PipelineCapability[]> {
    const tools: PipelineCapability[] = []
    for (const id of ids) {
      const found = await this.capability(id)
      const { manifest } = found
      const params = { capability: manifest?.name ?? id }
      if (!manifest) {
        throw new PipelineStageError({ code: 'pipelineCapabilityMissing', params }, found.error)
      }
      if (
        !manifest.stages.includes('deliver') ||
        manifest.effect === 'live' ||
        manifest.credentials.length > 0 ||
        (manifest.kind === 'script' && !manifest.command)
      ) {
        throw new BotFailureError('pipelineDeliverUnsupported', params)
      }
      if (starting && !found.trusted) {
        throw new BotFailureError('pipelineCapabilityUntrusted', params)
      }
      tools.push(found)
    }
    return tools
  }

  async collect(
    collect: PipelineConfig['collect'],
    round: { pipeline: { id: string; name: string }; round: number } | null
  ): Promise<PipelineCollectOutput> {
    const { manifest, folder, trusted } = await this.requireCollector(collect)
    if (!manifest?.command || !trusted) {
      throw new BotFailureError('pipelineCapabilityUntrusted', {
        capability: manifest?.name ?? collect.capabilityId
      })
    }
    const output = await runCheckedPipelineScript(
      { folder, command: manifest.command, timeoutSeconds: manifest.timeoutSeconds },
      { version: 1, stage: 'collect', params: collect.params, ...round },
      PipelineCollectOutput,
      await this.credentialsFor(manifest)
    )
    if (output.status !== 'ok') {
      throw new Error(output.summary || output.status)
    }
    return output
  }

  /** Runs the collector without starting a round or saving anything. */
  async tryCollect(collect: PipelineConfig['collect']): Promise<PipelineCollectTrial> {
    const { summary, items } = await this.collect(collect, null)
    return { summary, count: items.length, items: items.slice(0, 5) }
  }
}
