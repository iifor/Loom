import type { EventEmitter } from 'node:events'
import type { Duplex, Readable, Writable } from 'node:stream'

type Done = (error?: NodeJS.ErrnoException | null) => void
type Result<T> = (error: NodeJS.ErrnoException | undefined, result: T) => void

export type ClientChannel = Duplex & {
  stdin: Writable
  stderr: Readable
  close(): void
  setWindow?(rows: number, columns: number, height: number, width: number): void
  signal?(name: string): void
}

export type PseudoTtyOptions = {
  term?: string
  rows?: number
  cols?: number
  height?: number
  width?: number
}

export type ShellOptions = { env?: Record<string, string> }

export type Client = EventEmitter & {
  exec(command: string, callback: Result<ClientChannel>): void
  shell(terminal: PseudoTtyOptions, options: ShellOptions, callback: Result<ClientChannel>): void
  sftp(callback: Result<SFTPWrapper>): void
  forwardOut(
    sourceHost: string,
    sourcePort: number,
    host: string,
    port: number,
    callback: Result<ClientChannel>
  ): void
}

type FileStats = { mode: number; isDirectory(): boolean; isFile(): boolean }
export type FileEntryWithStats = { filename: string; attrs: FileStats }

export type SFTPWrapper = EventEmitter & {
  readFile(path: string, encoding: BufferEncoding, callback: Result<string | Buffer>): void
  writeFile(
    path: string,
    data: string | Buffer,
    options: { encoding?: BufferEncoding; mode?: number },
    callback: Done
  ): void
  stat(path: string, callback: Result<FileStats>): void
  lstat(path: string, callback: Result<FileStats>): void
  readdir(path: string, callback: Result<FileEntryWithStats[]>): void
  realpath(path: string, callback: Result<string>): void
  rename(source: string, destination: string, callback: Done): void
  ext_openssh_rename(source: string, destination: string, callback: Done): void
  ext_openssh_hardlink(source: string, destination: string, callback: Done): void
  chmod(path: string, mode: number, callback: Done): void
  mkdir(path: string, callback: Done): void
  unlink(path: string, callback: Done): void
  rmdir(path: string, callback: Done): void
  fastGet(source: string, destination: string, callback: Done): void
  createWriteStream(
    path: string,
    options?: { flags?: string; mode?: number; highWaterMark?: number }
  ): Writable
  end(): void
}
