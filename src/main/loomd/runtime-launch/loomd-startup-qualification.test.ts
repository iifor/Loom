import { readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LOOMD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/loomd-managed-launch-env'
import {
  consumeLoomdStartupQualification,
  isQualifiableLoomdSlot,
  loomdStartupQualificationKey,
  loomdStartupQualificationUnchangedBy,
  recordLoomdStartupQualification
} from './loomd-startup-qualification'
import { createQualifiableLoomdSlot } from './testing/qualifiable-loomd-slot-fixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

/** Same length and same mtime: only the inode change time tells the files apart. */
async function rewriteInPlace(path: string): Promise<void> {
  const before = await stat(path)
  const text = await readFile(path, 'utf8')
  await writeFile(path, text.replace(/^\/\//, '/*').replace(/\n$/, '*'))
  await utimes(path, before.atime, before.mtime)
}

describe('startup qualification of a standalone slot', () => {
  it('admits only a slot directly under the serving profile, or a managed one', async () => {
    const { userDataPath, slotDir } = await createQualifiableLoomdSlot()
    const profile = { LOOM_USER_DATA: userDataPath }

    expect(await isQualifiableLoomdSlot(slotDir, profile, undefined)).toBe(true)
    expect(
      await isQualifiableLoomdSlot(
        slotDir,
        { LOOM_USER_DATA: join(userDataPath, 'other') },
        undefined
      )
    ).toBe(false)
    expect(
      await isQualifiableLoomdSlot(
        join(userDataPath, '.loom-remote', 'runtimes'),
        profile,
        undefined
      )
    ).toBe(false)
    expect(await isQualifiableLoomdSlot('/opt/loom-server/loomd', profile, undefined)).toBe(false)

    // A data root configured through a link owns the same slots, whichever spelling the slot has.
    const alias = `${userDataPath}-alias`
    await symlink(userDataPath, alias)
    cleanups.push(() => rm(alias, { force: true }))
    const aliased = { LOOM_USER_DATA: alias }
    expect(await isQualifiableLoomdSlot(slotDir, aliased, undefined)).toBe(true)
    expect(
      await isQualifiableLoomdSlot(
        join(alias, '.loom-remote', basename(slotDir)),
        profile,
        undefined
      )
    ).toBe(true)
    expect(await isQualifiableLoomdSlot('/opt/loom-server/loomd', aliased, undefined)).toBe(false)
    expect(
      await isQualifiableLoomdSlot(
        '/opt/loom-server/loomd',
        { [LOOMD_MANAGED_ACTIVATION_ROOT_ENV]: '/x' },
        undefined
      )
    ).toBe(true)
  })

  it('vouches once for a slot the full check left untouched', async () => {
    const { slotDir, version } = await createQualifiableLoomdSlot()

    const { key } = await loomdStartupQualificationUnchangedBy(
      slotDir,
      version,
      async () => 'checked'
    )
    expect(key).not.toBeNull()
    await recordLoomdStartupQualification(slotDir, key!)

    const atLaunch = await loomdStartupQualificationKey(slotDir, version)
    expect(await consumeLoomdStartupQualification(slotDir, atLaunch)).toBe(true)
    expect(await consumeLoomdStartupQualification(slotDir, atLaunch)).toBe(false)
  })

  it('does not vouch when a file changed while the full check ran', async () => {
    const { slotDir, version, artifacts } = await createQualifiableLoomdSlot()

    const { key } = await loomdStartupQualificationUnchangedBy(slotDir, version, () =>
      rewriteInPlace(join(slotDir, artifacts[0]))
    )

    expect(key).toBeNull()
  })

  it.each(['artifact', 'runtime', 'environment'] as const)(
    'requires the full check again after the %s changes',
    async (changed) => {
      const { slotDir, version, artifacts, userDataPath } = await createQualifiableLoomdSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      const env = { TMPDIR: '/tmp/one' }
      await recordLoomdStartupQualification(
        slotDir,
        await loomdStartupQualificationKey(slotDir, version, env, runtime)
      )

      if (changed === 'artifact') {
        await rewriteInPlace(join(slotDir, artifacts.at(-1)!))
      } else if (changed === 'runtime') {
        await rewriteInPlace(runtime)
      }
      const atLaunch = await loomdStartupQualificationKey(
        slotDir,
        version,
        changed === 'environment' ? { TMPDIR: '/tmp/two' } : env,
        runtime
      )

      expect(await consumeLoomdStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )

  it.each([
    ['LOOM_USE_RUST_PTY_HOST', { LOOM_USE_RUST_PTY_HOST: '1' }, { LOOM_USE_RUST_PTY_HOST: '0' }],
    [
      'LOOM_TERMINAL_HOST_BIN',
      { LOOM_TERMINAL_HOST_BIN: '/a/loom-terminal-host' },
      { LOOM_TERMINAL_HOST_BIN: '/b/loom-terminal-host' }
    ]
  ] as const)(
    'invalidates qualification when %s changes',
    async (_name, initialEnv, changedEnv) => {
      const { slotDir, version, userDataPath } = await createQualifiableLoomdSlot()
      const runtime = join(userDataPath, 'node')
      await writeFile(runtime, '// runtime 1\n')
      await recordLoomdStartupQualification(
        slotDir,
        await loomdStartupQualificationKey(slotDir, version, initialEnv, runtime)
      )

      const atLaunch = await loomdStartupQualificationKey(slotDir, version, changedEnv, runtime)
      expect(await consumeLoomdStartupQualification(slotDir, atLaunch)).toBe(false)
    }
  )
})
