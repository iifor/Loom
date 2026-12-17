// What is live right now, as the release script sees it. Loom's own record only knows its own
// releases, so anything put live another way would otherwise be overwritten unseen.
import {
  PipelineCurrentOutput,
  type PipelineCurrentOutput as Current
} from '../../shared/pipelines/pipeline-release-output'
import type { PipelineReleaseRisk } from '../../shared/pipelines/pipeline-release'
import type { LoomRuntimeService } from '../runtime/loom-runtime'
import { PipelineStageError } from './pipeline-collector'
import { buildsOnLive } from './pipeline-delivery-workspace'
import type { ReleaseRecord } from './pipeline-release-row'
import type { PipelineReleaseScripts } from './pipeline-release-scripts'
import type { DeliveryRecord } from './pipeline-rows'
import type { PipelineStore } from './pipeline-store'

/** Null when the script has no way to tell. */
export async function readLive(
  scripts: PipelineReleaseScripts,
  { id, config }: ReleaseRecord
): Promise<Current | null> {
  const { manifest } = await scripts.require(config.deploy, 'deploy', true)
  if (!manifest.current) {
    return null
  }
  const said = await scripts.run(config.deploy, 'current', { release: id }, PipelineCurrentOutput)
  if (said.status !== 'ok') {
    throw new PipelineStageError({ code: 'pipelineReleaseLiveUnread' }, said.summary)
  }
  return said
}

/** The script's word over Loom's record: an unmarked version is unknown, not the last release. */
export function liveCommit(
  store: PipelineStore,
  { projectId }: ReleaseRecord,
  live: Current | null
): string | null {
  return live ? live.commit : projectId ? (store.liveRelease(projectId)?.commit ?? null) : null
}

/** What the owner has to know when this is not simply the next step after what is live. */
export async function liveRisks(
  runtime: LoomRuntimeService,
  store: PipelineStore,
  { projectId, commit }: ReleaseRecord,
  { workspace }: DeliveryRecord,
  live: Current | null
): Promise<PipelineReleaseRisk[]> {
  if (!live || !projectId || !workspace || !commit) {
    return []
  }
  const last = store.liveRelease(projectId)?.commit ?? null
  const risk = (reason: 'unknown' | 'missing' | 'moved'): PipelineReleaseRisk[] => [
    { from: 'live', reason, summary: live.summary, last }
  ]
  if (!live.commit) {
    return risk('unknown')
  }
  const where = { projectId, workspace }
  if ((await buildsOnLive(runtime, where, live.commit, commit)) === null) {
    return risk('missing')
  }
  // Someone took Loom's last release down again, and this result would bring it back.
  return last && (await buildsOnLive(runtime, where, last, live.commit)) === false
    ? risk('moved')
    : []
}
