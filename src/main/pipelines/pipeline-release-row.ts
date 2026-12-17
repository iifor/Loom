import type {
  PipelineCurrentOutput,
  PipelineDeployOutput,
  PipelinePrepareOutput
} from '../../shared/pipelines/pipeline-release-output'
import {
  PipelineReleaseConfig,
  type PipelineRelease,
  type PipelineReleaseStatus,
  type PipelineReleaseVerdict
} from '../../shared/pipelines/pipeline-release'

export type ReleaseRecord = Omit<
  PipelineRelease,
  'canRollBack' | 'asking' | 'liveSummary' | 'previewUrl'
> & {
  pipelineId: string
  attempt: number
  config: PipelineReleaseConfig
  projectId: string | null
  commit: string | null
  deployHash: string | null
  deployed: PipelineDeployOutput | null
  live: PipelineCurrentOutput | null
  prepared: PipelinePrepareOutput | null
  previewOpen: boolean
  lookSince: number | null
  firstLook: PipelineReleaseVerdict | null
  requestId: string | null
  requestText: string | null
  requestedAt: number | null
  nudges: number
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const time = (value: unknown): number | null => (value === null ? null : Number(value))
const json = (value: unknown) => (value === null ? null : JSON.parse(String(value)))

export function releaseRow(row: Record<string, unknown>): ReleaseRecord {
  const deployed: PipelineDeployOutput | null = json(row.deployed)
  return {
    id: String(row.id),
    pipelineId: String(row.pipeline_id),
    deliveryId: String(row.delivery_id),
    attempt: Number(row.attempt),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the column's CHECK allows only these.
    status: row.status as PipelineReleaseStatus,
    config: PipelineReleaseConfig.parse(json(row.config)),
    projectId: text(row.project_id),
    commit: text(row.commit_id),
    deployHash: text(row.deploy_hash),
    checkSummary: text(row.check_summary),
    risks: json(row.risks),
    digest: text(row.digest),
    deployed,
    deploySummary: deployed?.summary ?? null,
    url: deployed?.url ?? null,
    live: json(row.live),
    prepared: json(row.prepared),
    previewOpen: row.preview_open === 1,
    before: json(row.before),
    lookSince: time(row.look_since),
    firstLook: json(row.first_look),
    verdict: json(row.verdict),
    failure: json(row.failure),
    sessionId: text(row.session_id),
    requestId: text(row.request_id),
    requestText: text(row.request_text),
    requestedAt: time(row.requested_at),
    nudges: Number(row.nudges),
    createdAt: Number(row.created_at),
    releasedAt: time(row.released_at),
    endedAt: time(row.ended_at)
  }
}
