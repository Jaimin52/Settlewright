const { spawn } = require('node:child_process')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
module.exports = async function serve(options = {}) {
  const dir = mkdtempSync(join(require('node:os').tmpdir(), 'sw-portal-'))
  const file = options.file || join(dir, 'test.db')
  const child = spawn(
    process.execPath,
    [join(__dirname, '../server.ts'), ...(process.env.RF_TEST_PG === '1' ? [] : ['--local'])],
    {
      env: {
        ...process.env,
        PORT: '0',
        HOST: '127.0.0.1',
        RF_HTTPS: '0',
        RF_OPEN: '0',
        RF_DEMO: '1',
        RF_LAB: '1',
        RF_DB: file,
        NODE_ENV: 'test',
        RF_MAIL_MODE: 'off',
        RF_TRUST_PROXY: '0',
        RESEND_API_KEY: '',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
        RF_GATEWAY_ORG: '',
        STRIPE_TEST_KEY: '',
        RAZORPAY_TEST_ID: '',
        RAZORPAY_TEST_SECRET: '',
        RF_HOOK_ORG: options.org || '',
        RF_HOOK_SECRET: options.secret || '',
        RF_OPENAI_KEY: '',
        ...(options.production
          ? {
              NODE_ENV: 'production',
              RF_PUBLIC_ORIGIN: 'https://app.example.org',
              RF_MAIL_MODE: 'resend',
              RF_MAIL_FROM: 'test@example.org',
              RESEND_API_KEY: 'test-placeholder',
              RF_AUTH_SECRET: require('node:crypto').randomBytes(32).toString('hex'),
            }
          : {}),
      },
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  )
  const url = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(Error('Test server exited')))
    child.stdout.on('data', (chunk) => {
      const m = String(chunk).match(/http:\/\/127.0.0.1:\d+/)
      if (m) resolve(m[0])
    })
  })
  const close = async () => {
    if (child.exitCode === null)
      await new Promise((resolve) => {
        child.once('exit', resolve)
        child.kill()
      })
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  return { url, close, file }
}
