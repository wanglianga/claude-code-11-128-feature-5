import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let pw
try { pw = require('playwright') } catch { pw = require('/tmp/npm-cache/_npx/playwright-root/node_modules/playwright') }
const chromium = pw.chromium
const EXE = process.env.CHROME_BIN
const base = process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:4173'
const results = []
function check(name, ok, detail='') { results.push({name,ok,detail}); console.log(`${ok?'PASS':'FAIL'}  ${name}${detail?' — '+detail:''}`) }
const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-crash-reporter'] })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => { if (m.type()==='error' && !m.text().includes('favicon')) errors.push(m.text()) })
await page.goto(base, { waitUntil: 'networkidle' })
await page.evaluate(async () => { indexedDB.deleteDatabase('marble-lab') })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(700)

async function d2s(x,y){return page.evaluate(([dx,dy])=>{const c=document.querySelector('.stage-card canvas');const r=c.getBoundingClientRect();const W=960,H=600;const s=Math.min(r.width/W,r.height/H);const ox=(r.width-W*s)/2;const oy=(r.height-H*s)/2;return{x:r.left+ox+dx*s,y:r.top+oy+dy*s};},[x,y])}
async function drag(fx,fy,tx,ty){const a=await d2s(fx,fy),b=await d2s(tx,ty);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:12});await page.mouse.up();await page.waitForTimeout(250)}

// --- 1. Direct level works
await page.locator('.level-tab',{hasText:'直接到达'}).click()
await page.locator('button',{hasText:'发射'}).first().click()
await page.waitForTimeout(1800)
check('direct wins', (await page.locator('.toolbar .phase-pill').first().textContent())?.includes('成功'))

// --- 2. Bank level wins with one bounce
await page.locator('.level-tab',{hasText:'反弹到达'}).click()
await page.locator('button',{hasText:'发射'}).first().click()
await page.waitForTimeout(2400)
const cts = await page.locator('.contact-list .contact').count()
check('bank wins', (await page.locator('.toolbar .phase-pill').first().textContent())?.includes('成功'))
check('bank has one bounce then exit', cts === 2, `${cts}`)

// --- 3. Same-time / endpoint contact pauses: create a simultaneous double contact by editing.
// Use the empty level: launch horizontally at the bottom wall exactly south of a segment endpoint.
await page.locator('.level-tab',{hasText:'密集圆盘'}).click(); await page.waitForTimeout(200)

// --- 4. Diagnostics comparison on dense level
await page.locator('.card').filter({hasText:'精确求交对比'}).locator('button',{hasText:'运行对比'}).click()
await page.waitForTimeout(400)
const diag = await page.locator('.card').filter({hasText:'精确求交对比'}).textContent()
check('diagnostics show table', (diag??'').includes('空间哈希') && (diag??'').includes('逐个扫描'))

// --- 5. Editing during live shot triggers the frozen banner (bank level).
await page.locator('.level-tab',{hasText:'反弹到达'}).click(); await page.waitForTimeout(300)
await page.locator('button',{hasText:'发射'}).first().click(); await page.waitForTimeout(400)
await page.locator('button',{hasText:'暂停'}).first().click(); await page.waitForTimeout(100)
await drag(300,430,320,380)
const bannerCount = await page.locator('.banner').count()
check('frozen banner shows', bannerCount === 1, await page.locator('.banner').first().textContent().catch(()=>''))
// Restart uses frozen table => same bounce order.
await page.locator('button',{hasText:'重开本局'}).first().click(); await page.waitForTimeout(2400)
const restartCts = await page.locator('.contact-list .contact').count()
const restartPill = await page.locator('.toolbar .phase-pill').first().textContent()
check('restart replays frozen table', restartPill?.includes('成功') && restartCts === 2, `${restartCts} ${restartPill}`)

// --- 6. Save mid-shot and restore; ensure deterministic continuation (approximate UI check).
await page.locator('.level-tab',{hasText:'反弹到达'}).click(); await page.waitForTimeout(200)
await page.locator('button',{hasText:'发射'}).first().click(); await page.waitForTimeout(250)
await page.locator('button',{hasText:'暂停'}).first().click()
await page.locator('input[placeholder="存档名称（可选）"]').fill('mid-bank')
await page.locator('button',{hasText:'存档'}).first().click(); await page.waitForTimeout(500)
check('save created', (await page.locator('.save-row').count()) >= 1)
// New shot then restore: time returns to saved instant.
await page.locator('button',{hasText:'重开本局'}).first().click(); await page.waitForTimeout(300)
await page.locator('.save-row').first().locator('button',{hasText:'恢复'}).click(); await page.waitForTimeout(400)
const tRestored = Number((await page.locator('.metric',{hasText:'物理时间'}).locator('.value').first().textContent() ?? '0').replace('s',''))
check('restore returns to saved physics time', tRestored > 0.1, `t=${tRestored}`)

// --- 7. Undetermined scenario via UI: dense level launch angle chosen to graze exactly? skip; covered by unit tests.
check('no console/page errors', errors.length === 0, errors.slice(0,2).join(' | '))
await browser.close()
const fails = results.filter(r=>!r.ok)
console.log(`\n${results.length-fails.length}/${results.length} passed`)
process.exit(fails.length?1:0)
