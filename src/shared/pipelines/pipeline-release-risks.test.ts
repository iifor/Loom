import { describe, expect, it } from 'vitest'
import { findStoredDataChanges } from './pipeline-release-risks'

const diff = (file: string, ...lines: string[]): string =>
  [
    `diff --git a/${file} b/${file}`,
    'index 1..2 100644',
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -1,0 +1,9 @@ context',
    ...lines
  ].join('\n')

describe('findStoredDataChanges', () => {
  it('names added lines and migration files that touch stored data', () => {
    expect(
      findStoredDataChanges(
        [
          diff('db/migrations/7_status.ts', '+export const up = 1'),
          diff(
            'src/save.ts',
            '+  await db.run("ALTER TABLE feedback ADD status TEXT")',
            '+  await db.run(`delete from feedback where old = 1`)',
            '+  UPDATE "feedback" SET status = 1',
            '+  await prisma.feedback.deleteMany({})',
            '+++ drop table feedback'
          )
        ].join('\n')
      )
    ).toEqual([
      'db/migrations/7_status.ts',
      'src/save.ts: await db.run("ALTER TABLE feedback ADD status TEXT")',
      'src/save.ts: await db.run(`delete from feedback where old = 1`)',
      'src/save.ts: UPDATE "feedback" SET status = 1',
      'src/save.ts: await prisma.feedback.deleteMany({})',
      'src/save.ts: ++ drop table feedback'
    ])
  })

  it('leaves removed lines and ordinary code alone', () => {
    expect(
      findStoredDataChanges(
        diff('src/page.tsx', '-DROP TABLE feedback', '+const table = createTable()', '+update(set)')
      )
    ).toEqual([])
  })
})
