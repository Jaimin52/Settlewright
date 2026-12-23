import { docker } from './docker.mjs'
import { existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const mode = process.argv[2]
if (!['up', 'stop', 'status'].includes(mode)) throw Error('Choose up, status or stop')
mkdirSync('data', { recursive: true })
const file = 'data/ops.env'
const names = [
  'PG_ROOT_PASSWORD',
  'RF_APP_PASSWORD',
  'RF_AUTH_SECRET',
  'RF_METRICS_TOKEN',
  'RF_GRAFANA_PASSWORD',
]
if (!existsSync(file)) {
  if (mode !== 'up') throw Error('Create the isolated staging environment first')
  writeFileSync(
    file,
    names.map((name) => name + '=' + randomBytes(32).toString('hex')).join('\n') + '\n',
    { flag: 'wx', mode: 0o600 }
  )
}
const env = { ...process.env }
for (const k of Object.keys(env))
  if (k.startsWith('SW_') || k.startsWith('RF_') || k.startsWith('COMPOSE_') || names.includes(k))
    delete env[k]
const command = ['compose', '--env-file', file, '-f', 'compose.yaml', '-f', 'ops/stack.yaml']
docker(
  [
    ...command,
    ...(mode === 'up'
      ? ['up', '-d', '--build', '--wait', '--wait-timeout', '150']
      : [mode === 'status' ? 'ps' : 'stop']),
  ],
  { env }
)
if (mode === 'up') {
  docker(
    [...command, 'cp', 'edge:/data/caddy/pki/authorities/local/root.crt', 'data/staging-root.crt'],
    { env }
  )
  console.log(
    'Staging https://localhost:4443 · Mailpit http://127.0.0.1:8026 · Grafana http://127.0.0.1:3300'
  )
  console.log('Grafana user admin · password in data/ops.env · local CA in data/staging-root.crt')
}
