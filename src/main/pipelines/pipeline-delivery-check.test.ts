import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findDeliveryFile } from './pipeline-delivery-check'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'loom-delivery-'))
  mkdirSync(join(root, 'work', 'evidence'), { recursive: true })
  mkdirSync(join(root, 'work-other'))
  writeFileSync(join(root, 'work', 'evidence', 'a.txt'), 'ok')
  writeFileSync(join(root, 'secret.txt'), 'no')
  writeFileSync(join(root, 'work-other', 'b.txt'), 'no')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('findDeliveryFile', () => {
  it('finds files only inside the folders of the work', async () => {
    const work = join(root, 'work')
    const find = async (named: string) => (await findDeliveryFile(named, [work]))?.name ?? null
    expect(await find('evidence/a.txt')).toBe('evidence/a.txt')
    expect(await find(join(work, 'evidence', 'a.txt'))).toBe('evidence/a.txt')
    expect(await find('../secret.txt')).toBeNull()
    expect(await find(join(root, 'secret.txt'))).toBeNull()
    expect(await find(join(root, 'work-other', 'b.txt'))).toBeNull()
    expect(await find('evidence')).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('does not follow a link out of them', async () => {
    const work = join(root, 'work')
    symlinkSync(join(root, 'secret.txt'), join(work, 'link.txt'))
    expect(await findDeliveryFile('link.txt', [work])).toBeNull()
  })
})
