import { readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type Row = Record<string, any>
type Value = number | string | null
export type Query = ((sql: string, ...args: Value[]) => Promise<Row[]>) & {
  forUpdate?: string
  csv?: (sql: string, ...args: Value[]) => Promise<Row[]>
}
export type Transaction = <T>(fn: (query: Query) => Promise<T>) => Promise<T>
export type Database = {
  query: Query
  tx: Transaction
  read: Transaction
  close: () => Promise<void>
  backend: string
}
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
const immutable = ['audit', 'journal', 'messages']
export async function connect(local: boolean): Promise<Database> {
  if (local) {
    const file = process.env.RF_DB || 'data/portal.sqlite'
    mkdirSync(dirname(file), { recursive: true })
    const d = new DatabaseSync(file)
    d.exec(
      'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;' +
        schema
    )
    for (const table of immutable)
      for (const change of ['DELETE', 'UPDATE']) {
        d.exec(`CREATE TRIGGER IF NOT EXISTS protect_${table}_${change} BEFORE ${change} ON ${table}
        BEGIN SELECT RAISE(ABORT,'immutable record'); END`)
      }
    const query: Query = async (sql, ...args) => d.prepare(sql).all(...args)
    // No network or password hashing inside a transaction. One FIFO for this connection.
    let tail: Promise<unknown> = Promise.resolve()
    const transaction =
      (begin: string): Transaction =>
      (fn) => {
        const result = tail.then(async () => {
          d.exec(begin)
          try {
            const out = await fn(query)
            d.exec('COMMIT')
            return out
          } catch (e) {
            d.exec('ROLLBACK')
            throw e
          }
        })
        tail = result.catch(() => {})
        return result
      }
    const tx = transaction('BEGIN IMMEDIATE'),
      read = transaction('BEGIN')
    return {
      backend: 'SQLite local',
      tx,
      read,
      query: (sql, ...p) => read((q) => q(sql, ...p)),
      close: async () => {
        await tail
        d.close()
      },
    }
  }
  if (!process.env.DATABASE_URL)
    throw Error('Set DATABASE_URL for PostgreSQL or run npm run local explicitly.')
  const driver = 'pg'
  const pg = (await import(driver)).default
  pg.types.setTypeParser(20, (v: string) => {
    const n = Number(v)
    if (!Number.isSafeInteger(n)) throw Error('Integer exceeds safe range')
    return n
  })
  const max = Number(process.env.RF_PG_POOL || 10)
  if (!Number.isInteger(max) || max < 1 || max > 100)
    throw Error('RF_PG_POOL must be between 1 and 100')
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max,
    connectionTimeoutMillis: 6000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 15000,
  })
  pool.on('error', (err: Error) => console.error('Database connection interrupted', err.message))
  const convert = (sql: string) => {
    let n = 0
    return sql.replaceAll('?', () => '$' + ++n)
  }
  const query: Query = async (sql, ...p) => (await pool.query(convert(sql), p)).rows
  const transaction =
    (begin: string): Transaction =>
    async (fn) => {
      const c = await pool.connect()
      let discard = false
      try {
        await c.query(begin)
        const run: Query = async (sql, ...p) => (await c.query(convert(sql), p)).rows
        run.forUpdate = ' FOR UPDATE'
        const result = await fn(run)
        await c.query('COMMIT')
        return result
      } catch (e) {
        try {
          await c.query('ROLLBACK')
        } catch {
          discard = true
        }
        throw e
      } finally {
        c.release(discard)
      }
    }
  // All parts of a dashboard must describe the same committed set of postings.
  const tx = transaction('BEGIN'),
    read = transaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  // Replicas never receive migration credentials. Fail closed on a missing migration or owner URL.
  try {
    const [access] = await query(`SELECT current_user='rf_app'
      AND NOT pg_has_role(current_user,'rf_owner','MEMBER')
      AND NOT has_schema_privilege('public','CREATE')
      AND (SELECT count(*)=3 FROM pg_class t
        WHERE relnamespace='public'::regnamespace AND relname IN ('audit','journal','messages')
        AND relowner='rf_owner'::regrole
        AND NOT has_table_privilege(t.oid,'UPDATE,DELETE,TRUNCATE,TRIGGER')
        AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid=t.oid
          AND tgname='protect_truncate' AND tgenabled IN ('O','A'))) AS ready`)
    if (!access.ready)
      throw Error('Use the restricted rf_app role and run scripts/migrate.sql before startup')
  } catch (error) {
    await pool.end()
    throw error
  }
  return { backend: 'PostgreSQL', query, tx, read, close: () => pool.end() }
}
