import { docker } from './docker.mjs'
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
const root = resolve('data', 'security')
mkdirSync(root, { recursive: true })
const temp = mkdtempSync(join(root, 'scan-'))
try {
  const image = docker(['build', '--quiet', '.'], { stdio: ['ignore', 'pipe', 'inherit'] }).trim()
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Build did not return a local image ID')
  docker(['image', 'save', '--output', join(temp, 'app.tar'), image])
  docker([
    'run',
    '--rm',
    '--mount',
    'type=bind,src=' + temp + ',dst=/input,readonly',
    '--mount',
    'type=bind,src=' + root + ',dst=/out',
    '-v',
    'settlewright_trivy_cache:/root/.cache/trivy',
    'aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36',
    'image',
    '--input',
    '/input/app.tar',
    '--scanners',
    'vuln',
    '--offline-scan',
    '--no-progress',
    '--format',
    'json',
    '--output',
    '/out/trivy.json',
  ])
  const findings = JSON.parse(readFileSync(join(root, 'trivy.json'))).Results.flatMap(
    (r) => r.Vulnerabilities || []
  )
  const urgent = findings.filter((f) => ['HIGH', 'CRITICAL'].includes(f.Severity))
  const fixable = urgent.filter((f) => f.FixedVersion)
  console.log('Local image scan', {
    total: findings.length,
    highOrCritical: urgent.length,
    withFix: fixable.length,
  })
  if (fixable.length) process.exitCode = 1
} finally {
  rmSync(temp, { recursive: true, force: true })
}
