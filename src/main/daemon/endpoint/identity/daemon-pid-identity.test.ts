import { describe, expect, it } from 'vitest'
import { commandLineMatchesDaemon } from './daemon-pid-identity'

describe('commandLineMatchesDaemon', () => {
  const winPipe = '\\\\?\\pipe\\loom-terminal-host-v72-0123456789ab'
  const winToken = 'C:\\Users\\alice\\AppData\\Roaming\\Loom\\daemon-runtime\\daemon-v72.token'

  it('rejects unrelated Windows processes even when command line contains the named pipe path', () => {
    expect(
      commandLineMatchesDaemon(
        `"C:\\Windows\\System32\\notepad.exe" --socket ${winPipe} --token ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(false)
    expect(
      commandLineMatchesDaemon(
        `C:\\Windows\\System32\\cmd.exe /c echo ${winPipe} ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(false)
    expect(
      commandLineMatchesDaemon(
        `cmd /c C:\\Program Files\\Loom\\loom-terminal-host.exe --socket ${winPipe} --token ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(false)
    expect(
      commandLineMatchesDaemon(
        `cmd.exe /c C:\\Program Files\\Loom\\loom-terminal-host.exe --socket ${winPipe} --token ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(false)
  })

  it('accepts daemon-entry and daemon-relay-entry with Windows pipe paths', () => {
    expect(
      commandLineMatchesDaemon(
        `"C:\\Program Files\\Loom\\Loom.exe" "C:\\Program Files\\Loom\\resources\\app.asar.unpacked\\out\\main\\daemon-entry.js" --socket ${winPipe} --token ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(true)
    expect(
      commandLineMatchesDaemon(
        `node /app/out/main/daemon-relay-entry.js --socket /tmp/daemon-v72.sock --token /tmp/daemon-v72.token`,
        '/tmp/daemon-v72.sock',
        '/tmp/daemon-v72.token'
      )
    ).toBe(true)
  })

  it('accepts legacy loom-terminal-host executables only when matched as argv[0]', () => {
    expect(
      commandLineMatchesDaemon(
        `"C:\\Program Files\\Loom\\resources\\bin\\loom-terminal-host.exe" --socket ${winPipe} --token ${winToken}`,
        winPipe,
        winToken
      )
    ).toBe(true)
    expect(
      commandLineMatchesDaemon(
        `/Applications/Loom Agents.app/Contents/Resources/bin/loom-terminal-host --socket /tmp/daemon-v65.sock --token /tmp/daemon-v65.token`,
        '/tmp/daemon-v65.sock',
        '/tmp/daemon-v65.token'
      )
    ).toBe(true)
    // Packaged macOS staged the binary under userData, whose path has a space and no `.app/`.
    const macUserData = '/Users/alice/Library/Application Support/Loom'
    const macStagedBin = `${macUserData}/rust-daemon-host/0123456789abcdef/loom-terminal-host`
    const macSocket = `${macUserData}/daemon/daemon-v65.sock`
    const macToken = `${macUserData}/daemon/daemon-v65.token`
    expect(
      commandLineMatchesDaemon(
        `${macStagedBin} --socket ${macSocket} --token ${macToken} --pid-record ${macUserData}/daemon/daemon-v65.pid --launch-nonce n --entry-path ${macStagedBin} --app-version 1.0.0 --spawner-exec-path ${macStagedBin} --login-session-watch`,
        macSocket,
        macToken
      )
    ).toBe(true)
    expect(
      commandLineMatchesDaemon(
        `/bin/sh rel dir/loom-terminal-host --socket ${macSocket} --token ${macToken} --entry-path ${macStagedBin}`,
        macSocket,
        macToken
      )
    ).toBe(false)
    expect(
      commandLineMatchesDaemon(
        `/app/bin/loom-terminal-host\0--socket\0/tmp/daemon-v65.sock\0--token\0/tmp/daemon-v65.token\0`,
        '/tmp/daemon-v65.sock',
        '/tmp/daemon-v65.token'
      )
    ).toBe(true)
    expect(
      commandLineMatchesDaemon(
        `/bin/sh -c "/app/bin/loom-terminal-host --socket /tmp/daemon-v65.sock --token /tmp/daemon-v65.token"`,
        '/tmp/daemon-v65.sock',
        '/tmp/daemon-v65.token'
      )
    ).toBe(false)
    expect(
      commandLineMatchesDaemon(
        `/bin/sh rel/loom-terminal-host --socket /tmp/daemon-v65.sock --token /tmp/daemon-v65.token`,
        '/tmp/daemon-v65.sock',
        '/tmp/daemon-v65.token'
      )
    ).toBe(false)
  })
})
