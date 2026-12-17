import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { PipelineDelivery } from '../../shared/pipelines/pipeline-delivery'
import type { DeliveryRecord } from './pipeline-rows'
import { PipelineDeliveriesStore } from './pipeline-store-deliveries'

type Decision = 'accept' | 'send_back' | 'discuss' | 'drop' | 'retry'

/** What the owner decided about carrying a brief out; every decision is kept. */
export abstract class PipelineDeliveryDecisionsStore extends PipelineDeliveriesStore {
  private decideDelivery(
    id: string,
    from: readonly PipelineDelivery['status'][],
    decision: { kind: Decision; by: string; digest?: string; comment?: string },
    apply: (delivery: DeliveryRecord) => void,
    now: number
  ): DeliveryRecord {
    this.transaction(() => {
      const delivery = this.delivery(id)
      if (!from.includes(delivery.status)) {
        throw new BotFailureError('pipelineDeliveryMoved')
      }
      this.db
        .prepare(
          `INSERT INTO delivery_decisions (delivery_id, attempt, decision, digest, comment, decided_by, decided_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          delivery.attempt,
          decision.kind,
          decision.digest ?? null,
          decision.comment ?? null,
          decision.by,
          now
        )
      apply(delivery)
    })
    return this.delivery(id)
  }

  /** The owner's yes to exactly the result named by `digest`. */
  acceptDelivery(id: string, digest: string, by: string, now = Date.now()): DeliveryRecord {
    return this.decideDelivery(
      id,
      ['confirming'],
      { kind: 'accept', by, digest },
      () => {
        if (this.attempts(id).at(-1)?.result?.digest !== digest) {
          throw new BotFailureError('pipelineDeliveryChanged')
        }
        this.move(id, 'accepted', now)
        this.cancelUnreleased(id, now)
      },
      now
    )
  }

  /** Another attempt at the same locked requirement: sent back with a comment, or tried again. */
  requeueDelivery(
    id: string,
    comment: string | null,
    by: string,
    now = Date.now()
  ): DeliveryRecord {
    return this.decideDelivery(
      id,
      comment === null ? ['failed'] : ['confirming', 'failed'],
      { kind: comment === null ? 'retry' : 'send_back', by, ...(comment ? { comment } : {}) },
      () => {
        this.move(id, 'queued', now)
        this.db.prepare('UPDATE deliveries SET next_comment = ? WHERE id = ?').run(comment, id)
      },
      now
    )
  }

  discussDelivery(id: string, comment: string, by: string, now = Date.now()): DeliveryRecord {
    return this.decideDelivery(
      id,
      ['queued', 'working', 'confirming', 'failed'],
      { kind: 'discuss', by, comment },
      () => this.returnBrief(id, comment, now),
      now
    )
  }

  dropDelivery(id: string, by: string, now = Date.now()): DeliveryRecord {
    return this.decideDelivery(
      id,
      ['queued', 'working', 'confirming', 'failed'],
      { kind: 'drop', by },
      ({ briefUid }) => {
        this.closeAttempt(id, {}, now)
        this.move(id, 'dropped', now)
        this.db.prepare("UPDATE briefs SET status = 'dropped' WHERE uid = ?").run(briefUid)
      },
      now
    )
  }
}
