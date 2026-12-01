// Browser behaviour test for periodic gates (周期挡门).
// Runs against a local server (vite dev or the production preview/static server).
// Usage:
//   CHROME_BIN=/path/to/chromium node e2e/gates.mjs [baseUrl]
// Playwright is resolved from the project, /tmp/pw-root, or the npx cache used
// by the other e2e scripts. This is a dev-only harness, not part of the runtime.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let chromium
try {
  chromium = require('playwright').chromium
} catch {
  try {
    chromium = require('/tmp/pw-root/node_modules/playwright').chromium
  } catch {
    chromium = require('/tmp/npm-cache/_npx/playwright-root/node_modules/playwright').chromium
  }
}

const base = process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:4173'
const EXE = process.env.CHROME_BIN || undefined

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' : ''}${detail}`)
}

const browser = await chromium.launch({
  executablePath: EXE,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--no-crashpad'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('console', (msg) => {
  if (msg.type() === 'error' && !msg.text().includes('favicon')) errors.push(msg.text())
})
page.on('pageerror', (err) => errors.push(String(err)))

await page.goto(base, { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  indexedDB.deleteDatabase('marble-lab')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(800)

async function d2s(x, y) {
  return page.evaluate(
    ([dx, dy]) => {
      const c = document.querySelector('.stage-card canvas')
      const r = c.getBoundingClientRect()
      const W = 960
      const H = 600
      const s = Math.min(r.width / W, r.height / H)
      const ox = (r.width - W * s) / 2
      const oy = (r.height - H * s) / 2
      return { x: r.left + ox + dx * s, y: r.top + oy + dy * s }
    },
    [x, y],
  )
}

async function waitPillIncludes(text, timeout = 12000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const t = (await page.locator('.toolbar .phase-pill').first().textContent().catch(() => '')) ?? ''
    if (t.includes(text)) return t.trim()
    await page.waitForTimeout(150)
  }
  return (await page.locator('.toolbar .phase-pill').first().textContent().catch(() => ''))?.trim() ?? ''
}

// 1) Open the gate seed level and inspect the timing workbench.
await page.locator('.level-tab', { hasText: '时序挡门' }).click()
await page.waitForTimeout(400)
check('gate card visible', await page.locator('.gate-card').count() === 1)
check('four per-gate query rows', (await page.locator('.gate-query').count()) === 4, `${await page.locator('.gate-query').count()}`)
check('calendar renders open + closed bands', (await page.locator('.gate-band.open').count()) > 0 && (await page.locator('.gate-band.closed').count()) > 0,
  `open=${await page.locator('.gate-band.open').count()} closed=${await page.locator('.gate-band.closed').count()}`)
check('scan table has showcase times', (await page.locator('.gate-scan-row').count()) >= 9, `${await page.locator('.gate-scan-row').count()}`)
check('add-gate tool chip present', await page.locator('.tool.gate-tool').count() === 1)

// 2) Choose t*=2.00 (canonical close at door clock 7 / demo G1 close at 3) and launch.
await page.locator('.gate-scan-row', { has: page.locator('.gate-scan-t', { hasText: '2.00' }) }).first().click()
await page.waitForTimeout(150)
const launchLabel = (await page.locator('.gate-launch-row button.primary').textContent()) ?? ''
check('launch button carries chosen t*', launchLabel.includes('2.00'), launchLabel.trim())
await page.locator('.gate-launch-row button.primary').click()
const jamPill = await waitPillIncludes('接触未定', 10000)
check('t*=2 pauses as undetermined (jam)', jamPill.includes('接触未定'), jamPill)
await page.waitForTimeout(300)
const jamReason = await page.locator('.reason').filter({ hasText: '夹球' }).first().textContent().catch(() => '')
check('jam reason explains door-closing inside segment', (jamReason ?? '').includes('夹球未定'), (jamReason ?? '').slice(0, 120))
const jamCandidate = await page.locator('.cand').first().textContent().catch(() => '')
check('jam candidate names the canonical gate', (jamCandidate ?? '').includes('基准门'), (jamCandidate ?? '').slice(0, 120))

// 3) Choose t*=0.00 (all gates open at arrival) and launch a winning shot.
await page.locator('.gate-scan-row', { has: page.locator('.gate-scan-t', { hasText: '0.00' }) }).first().click()
await page.waitForTimeout(150)
await page.locator('.gate-launch-row button.primary').click()
const winPill = await waitPillIncludes('成功', 15000)
check('t*=0 same angle reaches exit', winPill.includes('成功'), winPill)
await page.waitForTimeout(300)
const contactCount = await page.locator('.contact-list .contact').count()
check('winning run logs only the exit contact (gates pass silently)', contactCount === 1, `contacts=${contactCount}`)
const gateClockBadge = (await page.locator('.gate-clock-badge').first().textContent().catch(() => '')) ?? ''
check('canvas badge shows absolute gate clock', gateClockBadge.includes('门钟 t='), gateClockBadge.trim())

// 4) Select the canonical gate on canvas -> gate editor with T=4.
const g = await d2s(280, 300)
await page.mouse.click(g.x, g.y)
await page.waitForTimeout(300)
const editorVisible = await page.locator('.card').filter({ hasText: '选中：周期挡门' }).locator('.gate-editor').count()
check('selecting gate opens timing editor', editorVisible === 1)
const tField = page.locator('.gate-editor .field input[type="number"]').first()
check('gate period field shows T=4', (await tField.inputValue()) === '4', await tField.inputValue())

check('no console/page errors', errors.length === 0, errors.slice(0, 3).join(' | '))

await browser.close()
const fails = results.filter((r) => !r.ok)
console.log(`\n${results.length - fails.length}/${results.length} gate e2e checks passed`)
process.exit(fails.length ? 1 : 0)
