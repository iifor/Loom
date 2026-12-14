/** Standalone compiled `loomd` executable names used by zero-Node distribution slots. */
export const LOOMD_STANDALONE_POSIX_EXECUTABLE = 'loomd'
export const LOOMD_STANDALONE_WINDOWS_EXECUTABLE = 'loomd.exe'

export function loomdStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? LOOMD_STANDALONE_WINDOWS_EXECUTABLE
    : LOOMD_STANDALONE_POSIX_EXECUTABLE
}
