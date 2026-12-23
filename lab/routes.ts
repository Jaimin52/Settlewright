import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { open, check, audit, enqueue, InputError, type Row } from './src/store.ts'
import { seed, simulate, scenarios } from './src/simulator.ts'
import { ingest, review } from './src/engine.ts'
import { overview, detail, list, records } from './src/reports.ts'
import { importRows, csv, formats } from './src/imports.ts'
import { explain } from './src/integration.ts'

import type { ServerResponse } from 'node:http'
const env = process.env
const assets: Row = {
  '/': 'index.html',
  '/style.css': 'style.css',
  '/app.js': 'app.js',
  '/charts.js': 'charts.js',
  '/icons.svg': 'icons.svg',
  '/mark.svg': 'mark.svg',
}
const mime: Row = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
}

type Send = (data: any, status?: number, type?: string) => void
function make(org: string) {
  const path = resolve('data/labs', org + '.sqlite')
  mkdirSync(dirname(path), { recursive: true })
  const db = open(path)
  seed(db)
  const streams = new Set<ServerResponse>()
  const push = () => streams.forEach((s) => s.write('data: refresh\n\n'))
  let worker: Worker,
    closing = false
  function startWorker() {
    worker = new Worker(new URL('./src/worker.ts', import.meta.url), { workerData: path })
    worker.on('message', push)
    worker.on('error', (err) => console.error('Worker fault', err))
    worker.on('exit', () => {
      if (!closing)
        setTimeout(() => {
          if (!closing) startWorker()
        }, 800)
    })
  }
  startWorker()

  let touched = Date.now()
  const dispatch = async (
    user: string,
    route: string,
    q: Row,
    body: Row,
    post: boolean,
    send: Send,
    res: ServerResponse
  ) => {
    const role = 'admin',
      demo = true
    touched = Date.now()
    if (!post && Object.hasOwn(assets, route)) {
      const f = assets[route]
      return send(
        readFileSync(new URL('./public/' + f, import.meta.url)),
        200,
        mime[f.split('.').pop()]
      )
    }
    if (!post) {
      switch (route) {
        case '/api/me':
          return send({ role, demo, ai: !!env.RF_OPENAI_KEY, formats, scenarios })
        case '/api/overview':
          return send(overview(db, Number(q.days || 14)))
        case '/api/orders':
          return send(list(db, q))
        case '/api/detail':
          return send(detail(db, q.id || ''))
        case '/api/records':
          return send(records(db, q))
        case '/api/export':
          res.setHeader('Content-Disposition', 'attachment; filename="settlewright.csv"')
          return send(csv(list(db, q, true).rows), 200, 'text/csv')
        case '/api/stream':
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
          res.write(': connected\n\n')
          streams.add(res)
          res.on('close', () => streams.delete(res))
          return
        case '/metrics': {
          const stats = overview(db, 7)
          return send(
            ['open', 'dead', 'active']
              .map((k) => 'settlewright_' + k + ' ' + (stats as Row)[k])
              .join('\n') + '\n',
            200,
            'text/plain'
          )
        }
      }
      return send({ error: 'Not found' }, 404)
    }
    if (role !== 'admin') return send({ error: 'Read-only account' }, 403)
    const actor = user
    if (route === '/api/explain') {
      check(env.RF_OPENAI_KEY, 'AI is not configured')
      const { o, batch } = detail(db, body.id)
      return send({ answer: await explain(o, batch) })
    }
    if (route === '/api/crash') {
      audit(db, null, 'Worker interrupted', 'Automatic restart scheduled', actor)
      await worker.terminate()
      push()
      return send({ ok: true })
    }
    const result = db.atomic(() => {
      switch (route) {
        case '/api/simulate':
          check(scenarios.includes(body.scenario), 'Unknown scenario')
          return { id: simulate(db, body.scenario, actor) }
        case '/api/generate':
          check([100, 1000, 10000].includes(body.count), 'Unsupported size')
          return {
            job: enqueue(db, 'generate', {
              remaining: body.count,
              prefix: 'GEN-' + randomUUID().slice(0, 8),
            }),
          }
        case '/api/reconcile':
          check(
            !db.one("SELECT 1 FROM jobs WHERE kind='reconcile' AND state IN ('queued','running')"),
            'Review already queued'
          )
          return { job: enqueue(db, 'reconcile') }
        case '/api/review':
          review(db, body.id, body.action, body.note, actor, body.version, body.ref)
          break
        case '/api/import':
          return { count: importRows(db, body.kind, body.csv, actor) }
        case '/api/pause':
          db.set('paused', body.paused ? 'yes' : 'no')
          audit(db, null, body.paused ? 'Worker paused' : 'Worker resumed', 'Queue control', actor)
          break
        case '/api/retry':
          check(
            db.run(
              "UPDATE jobs SET state='queued',attempts=0,due=?,message='' WHERE id=? AND state='dead'",
              Date.now(),
              body.id
            ).changes,
            'Not a dead job'
          )
          audit(db, null, 'Replayed job', String(body.id), actor)
          break
        default:
          throw new InputError('Unknown action')
      }
      return { ok: true }
    })
    push()
    send(result)
  }
  return {
    dispatch,
    expire() {
      if (Date.now() - touched < 900000) {
        streams.forEach((r) => r.write(': ping\n\n'))
        return false
      }
      closing = true
      streams.forEach((r) => r.end())
      worker.terminate()
      db.close()
      return true
    },
  }
}
const labs = new Map<string, ReturnType<typeof make>>()
setInterval(() => {
  for (const [k, l] of labs) if (l.expire()) labs.delete(k)
}, 15000).unref()
export function lab(org: string) {
  if (!labs.has(org)) labs.set(org, make(org))
  return labs.get(org)!.dispatch
}
