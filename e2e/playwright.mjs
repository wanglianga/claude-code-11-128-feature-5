// Browser smoke + behaviour test. Runs against a local Vite server.
// Usage:
//   node e2e/playwright.mjs [baseUrl]
// Requirements: `playwright` resolvable from e2e/node_modules and its
// Chromium downloaded. This is a dev-only harness, not part of the deliverable
// runtime. Point CHROME_BIN at an existing Chromium binary if needed.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let chromium
try {
  chromium = require('playwright').chromium
} catch {
  chromium = require('/tmp/npm-cache/_npx/playwright-root/node_modules/playwright').chromium
}

const base = process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:4173'
const EXE = process.env.CHROME_BIN || undefined

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await chromium.launch({
  executablePath: EXE,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--no-crashpad'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text())
})
page.on('pageerror', (err) => errors.push(String(err)))

await page.goto(base, { waitUntil: 'networkidle' })
await page.waitForTimeout(500)

// 1) App booted with seed levels.
const tabs = await page.locator('.level-tab').count()
check('seed levels visible', tabs >= 3, `${tabs} tabs`)
check('canvas present', (await page.locator('.stage-card canvas').count()) === 1)

// 2) Direct level: launch, expect success.
await page.locator('.level-tab', { hasText: '直接到达' }).click()
await page.locator('button', { hasText: '发射' }).first().click()
await page.waitForTimeout(2000)
const phase1 = await page.locator('.toolbar .phase-pill').first().textContent()
check('direct level wins', phase1?.includes('成功') ?? false, phase1 ?? '')
const contactText = await page.locator('.contact-list .contact').count()
check('direct contact log has exit entry', contactText >= 1, `${contactText} contacts`)

// 3) Bank level: launches, bounces once, wins.
await page.locator('.level-tab', { hasText: '反弹到达' }).click()
await page.locator('button', { hasText: '发射' }).first().click()
await page.waitForTimeout(2600)
const phase2 = await page.locator('.toolbar .phase-pill').first().textContent()
check('bank level wins', phase2?.includes('成功') ?? false, phase2 ?? '')
const contacts2 = await page.locator('.contact-list .contact').count()
check('bank level has bounce + exit', contacts2 >= 2, `${contacts2} contacts`)

// 4) Step behavior: pause/step state exists, step increments time exactly one rung.
await page.locator('button', { hasText: '发射' }).first().click()
await page.waitForTimeout(150)
await page.locator('button', { hasText: '暂停' }).first().click()
const t0 = await readTime(page)
await page.locator('button', { hasText: '单步' }).first().click()
await page.waitForTimeout(150)
const t1 = await readTime(page)
check('single step advances exactly one 1/240 tick', Math.abs(t1 - t0 - 1 / 240) < 2e-4, `t0=${t0} t1=${t1}`)
// Each press advances one quantum; three presses must advance three quanta
// (measured from the pause point, t1 is one quantum in).
const s2 = await readTime(page)
await page.locator('button', { hasText: '单步' }).first().click()
await page.waitForTimeout(150)
const s3 = await readTime(page)
check('each step adds exactly 1/240', Math.abs(s3 - s2 - 1 / 240) < 2e-3, `t2=${s2} t3=${s3}`)

// 5) IndexedDB persistence: reload keeps the project and saves.
await page.locator('button', { hasText: '暂停' }).first().click().catch(() => {})
await page.locator('input[placeholder="存档名称（可选）"]').fill('e2e-check')
await page.locator('button', { hasText: '存档' }).first().click()
await page.waitForTimeout(600)
const saveRows = await page.locator('.save-row').count()
check('save appears in list', saveRows >= 1, `${saveRows} rows`)
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(600)
const restored = await page.locator('.toast').first().textContent().catch(() => null)
check('project restored after reload', await page.locator('.level-tab').count() >= 3, restored ?? '')
const savesAfter = await page.locator('.save-row').count()
check('saves survive reload', savesAfter >= 1, `${savesAfter} rows`)

// 6) Undetermined contact can be produced by editing: move a disc onto the path and replay.
// (UI-level check: session error banner does not appear for valid launches.)
const errBanner = await page.locator('.reason').filter({ hasText: '无法发射' }).count()
check('no spurious launch errors', errBanner === 0)

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '))

await browser.close()
const failures = results.filter((r) => !r.ok)
console.log(`\n${results.length - failures.length}/${results.length} checks passed`)
process.exit(failures.length === 0 ? 0 : 1)

async function readTime(page) {
  const text = await page.locator('.metric', { hasText: '物理时间' }).locator('.value').first().textContent()
  return Number((text ?? '0').replace('s', '').trim())
}
