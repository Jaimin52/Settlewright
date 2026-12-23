import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

export type DB = ReturnType<typeof open>
export type Row = Record<string, any>
export const DAY = 86400000
export function open(path: string) {
  const conn = new DatabaseSync(path)
  conn.exec(
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;'
  )
  if (!conn.prepare('PRAGMA user_version').get()?.user_version)
    conn.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  if (Number(conn.prepare('PRAGMA user_version').get()?.user_version) < 2)
    conn.exec(readFileSync(new URL('./rollup.sql', import.meta.url), 'utf8'))
  const cache = new Map<string, ReturnType<typeof conn.prepare>>()
  function stmt(sql: string) {
    if (!cache.has(sql)) {
      if (cache.size >= 150) cache.delete(cache.keys().next().value!)
      cache.set(sql, conn.prepare(sql))
    }
    return cache.get(sql)!
  }
  return {
    conn,
    run: (sql: string, ...args: any[]) => stmt(sql).run(...args),
    one: (sql: string, ...args: any[]) => stmt(sql).get(...args) as Row | undefined,
    all: (sql: string, ...args: any[]) => stmt(sql).all(...args) as Row[],
    atomic<T>(fn: () => T): T {
      conn.exec('BEGIN IMMEDIATE')
      try {
        const out = fn()
        conn.exec('COMMIT')
        return out
      } catch (e) {
        conn.exec('ROLLBACK')
        throw e
      }
    },
    setting: (key: string) =>
      stmt('SELECT val FROM settings WHERE key=?').get(key)?.val as string | undefined,
    set: (key: string, value: string) =>
      stmt('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, value),
    close: () => conn.close(),
  }
}
export class InputError extends Error {}
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new InputError(msg)
}
export function audit(
  db: DB,
  oid: string | null,
  title: string,
  detail: string,
  actor = 'System',
  time = Date.now()
) {
  db.run(
    'INSERT INTO history(oid,title,detail,actor,created) VALUES(?,?,?,?,?)',
    oid,
    title,
    detail,
    actor,
    time
  )
}
export function enqueue(db: DB, kind: string, payload: Row = {}, delay = 0) {
  const now = Date.now()
  return db.run(
    'INSERT INTO jobs(kind,payload,due,created,updated) VALUES(?,?,?,?,?)',
    kind,
    JSON.stringify(payload),
    now + delay,
    now,
    now
  ).lastInsertRowid
}
