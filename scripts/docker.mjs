import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
export const bin = join(
  process.env.LOCALAPPDATA || '',
  'Programs',
  'DockerDesktop',
  'resources',
  'bin'
)
if (process.platform === 'win32' && existsSync(join(bin, 'docker.exe')))
  process.env.PATH = bin + ';' + process.env.PATH
export function docker(args, options = {}) {
  return execFileSync('docker', args, {
    stdio: 'inherit',
    windowsHide: true,
    encoding: 'utf8',
    ...options,
  })
}
