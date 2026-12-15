import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'
import { listTaskSendBacks, sendBackTask } from './task-send-back'

const runId = 'run_legacy_local'
let db: OrchestrationDb | undefined

afterEach(() => {
  db?.close()
  db = undefined
})

describe('task send-back', () => {
  it('reopens the work until the limit, then asks the user through a gate', () => {
    db = new OrchestrationDb(':memory:')
    const build = db.createTask({ runId, spec: 'build it' })
    const test = db.createTask({ runId, spec: 'test it', deps: [build.id] })
    db.updateTaskStatus(build.id, 'completed')
    db.updateTaskStatus(test.id, 'completed')
    const input = {
      fromTaskId: test.id,
      toTaskId: build.id,
      maxRounds: 2,
      coordinator: 'run:x',
      runId
    }

    for (const round of [1, 2]) {
      const outcome = sendBackTask(db, { ...input, reason: `fails case ${round}` })
      expect(outcome.record).toMatchObject({ round, outcome: 'reopened' })
      expect(db.getTask(build.id)?.status).toBe('ready')
      expect(db.getTask(build.id)?.spec).toContain(`fails case ${round}`)
      expect(db.getTask(test.id)?.status).toBe('pending')
      // The check runs again only after the redone work completes.
      db.updateTaskStatus(build.id, 'completed')
      expect(db.getTask(test.id)?.status).toBe('ready')
      db.updateTaskStatus(test.id, 'completed')
    }

    const third = sendBackTask(db, { ...input, reason: 'still fails' })
    expect(third.record).toMatchObject({ round: 3, outcome: 'escalated' })
    expect(third.gate?.status).toBe('pending')
    expect(db.getTask(build.id)?.status).toBe('blocked')
    expect(db.getTask(test.id)?.status).toBe('completed')
    expect(listTaskSendBacks(db, runId, build.id).map((record) => record.round)).toEqual([1, 2, 3])
  })

  it('refuses to send back work that is still running', () => {
    db = new OrchestrationDb(':memory:')
    const build = db.createTask({ runId, spec: 'build it' })
    const test = db.createTask({ runId, spec: 'test it' })
    expect(() =>
      sendBackTask(db!, {
        fromTaskId: test.id,
        toTaskId: build.id,
        reason: 'early',
        maxRounds: 2,
        coordinator: 'run:x',
        runId
      })
    ).toThrowError(expect.objectContaining({ code: 'task_not_startable' }))
    expect(listTaskSendBacks(db, runId)).toEqual([])
  })
})
