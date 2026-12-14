import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { loomdTemplateMacEntitlements } = require('./packaged-loomd-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'loomd-template')

describe('loomdTemplateMacEntitlements', () => {
  it('gives the loomd server binary the app entitlements', () => {
    const loomd = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'loomd')
    expect(loomdTemplateMacEntitlements(loomd, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'loomd-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'loomd.node'),
      join(TEMPLATE_DIR, 'loomd', 'addon.node')
    ]) {
      expect(loomdTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
