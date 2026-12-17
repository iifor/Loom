import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { errorMessage } from '../../shared/errors/error-message'
import type { PipelineDeliveryFailure } from '../../shared/pipelines/pipeline-delivery'
import { PipelineStageError } from './pipeline-collector'

const DETAIL_MAX = 4_000

/** A refusal Loom made itself, before it ran or started anything. */
export const isPipelineRefusal = (error: unknown): boolean =>
  error instanceof BotFailureError || error instanceof PipelineStageError

/** What the owner is told; `otherwise` names a failure that has no code of its own. */
export function pipelineFailureOf(
  error: unknown,
  otherwise: PipelineDeliveryFailure['failure']['code']
): PipelineDeliveryFailure {
  return error instanceof PipelineStageError
    ? { failure: error.failure, detail: error.detail }
    : error instanceof BotFailureError
      ? { failure: error.data.botFailure, detail: null }
      : { failure: { code: otherwise }, detail: errorMessage(error).slice(0, DETAIL_MAX) }
}
