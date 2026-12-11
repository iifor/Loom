import { expect } from '@stablyai/playwright-test'
import { test } from '../electron-fixtures/orca-app'

test('background network requests do not automatically select a client certificate', async ({
  electronApp
}) => {
  const result = await electronApp.evaluate(({ app }) => {
    let prevented = false
    let continued = false
    app.emit(
      'select-client-certificate',
      {
        preventDefault: () => {
          prevented = true
        }
      },
      null,
      'https://example.test',
      [],
      () => {
        continued = true
      }
    )
    return { prevented, continued }
  })
  expect(result).toEqual({ prevented: true, continued: true })
})
