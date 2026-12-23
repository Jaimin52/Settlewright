import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import browser from './browser.cjs'
import checkInbox from '../scripts/check-inbox.cjs'
import { measure } from './load.mjs'

// Generate a new project, volumes and credentials even when a developer stack is running.
const secret = () => randomBytes(32).toString('hex')
const project = 'sw-test-' + secret().slice(0, 16)
const env = {
  ...process.env,
  COMPOSE_DISABLE_ENV_FILE: '1',
  SW_DATABASE: 'settlewright',
  PG_ROOT_PASSWORD: secret(),
  RF_METRICS_TOKEN: secret(),
  RF_GATEWAY_ORG: '',
  STRIPE_TEST_KEY: '',
  RAZORPAY_TEST_ID: '',
  RAZORPAY_TEST_SECRET: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  RF_APP_PASSWORD: secret(),
  RF_AUTH_SECRET: secret(),
  RF_HOOK_SECRET: '',
  RF_HOOK_ORG: '',
  RF_LOKI_URL: '',
  RF_REQUIRE_OWNER_MFA: '0',
  RF_LAB: '1',
  RF_DEMO: '1',
}
const bin = join(env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'resources', 'bin')
if (process.platform === 'win32' && existsSync(join(bin, 'docker.exe'))) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path')
  env[key] = bin + ';' + env[key]
}
function compose(args, capture = false) {
  return execFileSync(
    'docker',
    ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'tests/compose.yaml', ...args],
    { env, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' }
  )
}
function port(service, internal, index = '1') {
  const address = compose(['port', '--index', index, service, internal], true).trim()
  assert.match(address, /^127\.0\.0\.1:\d+$/)
  return address.split(':')[1]
}
compose(['config', '--quiet'])
try {
  compose(['up', '--build', '-d', '--scale', 'app=2', '--wait', '--wait-timeout', '120'])
  // In this disposable project, simulate an upgrade from the former runtime-owned schema.
  const sql = (statement) =>
    compose([
      'exec',
      '-T',
      'db',
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'settlewright',
      '-c',
      statement,
    ])
  sql(
    'ALTER TABLE journal OWNER TO rf_app; ALTER FUNCTION prevent_change() OWNER TO rf_app; GRANT CREATE ON SCHEMA public TO rf_app'
  )
  compose(['run', '--rm', '--no-deps', '-T', 'backup', 'before-upgrade'])
  compose([
    'run',
    '--rm',
    '--no-deps',
    '-T',
    'migrate',
    'psql',
    '-X',
    '-f',
    '/migration/scripts/migrations/rollback-002.sql',
  ])
  sql('SELECT 1/(CASE WHEN max(version)=1 THEN 1 ELSE 0 END) FROM rf_admin.versions')
  compose(['run', '--rm', '--no-deps', '-T', 'migrate'])
  sql(`BEGIN;
    SET LOCAL ROLE rf_app;
    DO $$
    DECLARE t text;
    BEGIN
      IF has_schema_privilege('rf_admin','USAGE') OR has_schema_privilege('public','CREATE') OR pg_has_role('rf_owner','MEMBER')
         OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'
           AND (relowner<>'rf_owner'::regrole OR has_table_privilege(oid,'TRUNCATE'))) THEN
        RAISE EXCEPTION 'Unexpected application role privileges';
      END IF;
      FOREACH t IN ARRAY ARRAY['journal','messages','audit'] LOOP
        BEGIN
          EXECUTE format('TRUNCATE %I',t);
          RAISE EXCEPTION 'runtime truncate succeeded';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END LOOP;
    END $$;
    RESET ROLE;
    SET LOCAL ROLE rf_owner;
    DO $$
    DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY['journal','messages','audit'] LOOP
        BEGIN
          EXECUTE format('TRUNCATE %I',t);
          RAISE EXCEPTION 'owner truncate succeeded';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM<>'immutable record' THEN RAISE; END IF;
        END;
      END LOOP;
    END $$;
    ROLLBACK;`)
  console.log('PASS · role separation, upgrade and immutable TRUNCATE guards on all three tables')
  const url = 'http://127.0.0.1:' + port('app', '4280')
  assert.deepEqual(await (await fetch(url + '/health')).json(), { ok: true })
  assert.equal((await fetch(url + '/metrics')).status, 401)
  const metrics = await fetch(url + '/metrics', {
    headers: { Authorization: 'Bearer ' + env.RF_METRICS_TOKEN },
  })
  assert.equal(metrics.status, 200)
  assert.match(await metrics.text(), /settlewright_queued_runs 0/)
  for (const name of [
    'main.css',
    'main.js',
    'mark.svg',
    'fonts.css',
    'inter.woff2',
    'manrope.woff2',
  ]) {
    const asset = await fetch(url + '/' + name)
    assert.ok(
      asset.ok && readFileSync(join('public', name)).equals(Buffer.from(await asset.arrayBuffer())),
      name + ' differs between the local and Docker builds'
    )
  }
  console.log('PASS · Docker serves the same JS and CSS as the offline build')
  const db =
    'postgresql://rf_app:' +
    env.RF_APP_PASSWORD +
    '@127.0.0.1:' +
    port('db', '5432') +
    '/settlewright'
  execFileSync(process.execPath, ['--test', 'tests/access.test.ts'], {
    stdio: 'inherit',
    env: { ...env, RF_TEST_PG: '1', DATABASE_URL: db },
  })
  const inbox = 'http://127.0.0.1:' + port('mailpit', '8025')
  const peer = 'http://127.0.0.1:' + port('app', '4280', '2')
  assert.notEqual(url, peer)
  await checkInbox(url, inbox)
  await browser(url, inbox, peer)
  await measure(peer)
  // Only the disposable project contains this scratch database.
  compose(['stop', 'app'])
  const fingerprint = (name) => {
    const run = (query) =>
      compose(
        [
          'exec',
          '-T',
          'db',
          'psql',
          '-X',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          'postgres',
          '-d',
          name,
          '-Atc',
          query,
        ],
        true
      ).trim()
    const tables = run(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1"
    ).split(/\r?\n/)
    assert.ok(tables.length >= 24 && tables.every((t) => /^[a-z_]+$/.test(t)))
    return run(
      tables
        .map(
          (t) =>
            "SELECT '" +
            t +
            "',count(*),md5(coalesce(string_agg(md5(row_to_json(r)::text),'' ORDER BY md5(row_to_json(r)::text)),'')) FROM " +
            t +
            ' r'
        )
        .join(' UNION ALL ') + ' ORDER BY 1'
    )
  }
  const before = fingerprint('settlewright')
  assert.match(before, /payments\|[1-9]/)
  compose(['run', '--rm', '--no-deps', '-T', 'backup', 'once'])
  compose(['run', '--rm', '--no-deps', '-T', 'backup', 'verify'])
  compose(['run', '--rm', '--no-deps', '-T', 'restore', 'rf_restore_test'])
  compose(['run', '--rm', '--no-deps', '-T', '-e', 'PGDATABASE=rf_restore_test', 'migrate'])
  assert.equal(fingerprint('rf_restore_test'), before)
  console.log('PASS · encrypted backup restored to a new database with every public table matching')
} finally {
  compose(['down', '--volumes', '--rmi', 'local'])
}
