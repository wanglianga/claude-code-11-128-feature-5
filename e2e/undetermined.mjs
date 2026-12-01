import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let pw
try { pw = require('playwright') } catch { pw = require('/tmp/npm-cache/_npx/playwright-root/node_modules/playwright') }
const chromium = pw.chromium
const EXE = process.env.CHROME_BIN
const base = process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:4173'
const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-crash-reporter'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors=[]
page.on('pageerror',e=>errors.push(String(e)))
await page.goto(base, { waitUntil:'networkidle' })
await page.evaluate(async()=>{indexedDB.deleteDatabase('marble-lab')})
await page.reload({waitUntil:'networkidle'}); await page.waitForTimeout(700)
// Add an empty level.
await page.locator('.card').filter({hasText:'关卡'}).locator('button',{hasText:'空白关卡'}).click()
await page.waitForTimeout(300)
// Emitter at (480,300) firing straight up (270°). Add a horizontal segment whose midpoint y=200 and a second one 1e-10 below => simultaneous.
const em = page.locator('.card').filter({hasText:'发射设置'})
const inputs = em.locator('input')
await inputs.nth(0).fill('480'); await inputs.nth(0).press('Enter')
await inputs.nth(1).fill('300'); await inputs.nth(1).press('Enter')
await inputs.nth(2).fill('270'); await inputs.nth(2).press('Enter')
await inputs.nth(3).fill('600'); await inputs.nth(3).press('Enter')
await page.waitForTimeout(300)
// Add a segment via UI tool: drag from (300,200) to (660,200).
async function d2s(x,y){return page.evaluate(([dx,dy])=>{const c=document.querySelector('.stage-card canvas');const r=c.getBoundingClientRect();const W=960,H=600;const s=Math.min(r.width/W,r.height/H);const ox=(r.width-W*s)/2;const oy=(r.height-H*s)/2;return{x:r.left+ox+dx*s,y:r.top+oy+dy*s};},[x,y])}
async function drag(fx,fy,tx,ty){const a=await d2s(fx,fy),b=await d2s(tx,ty);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:10});await page.mouse.up();await page.waitForTimeout(250)}
await page.locator('.card').filter({hasText:'关卡'}).locator('.tool',{hasText:'新线段'}).click()
await drag(300,200,660,200)
// Select it, then set exact endpoints in the inspector.
await page.mouse.click((await d2s(480,200)).x, (await d2s(480,200)).y); await page.waitForTimeout(200)
const sel = page.locator('.card').filter({hasText:'选中：线段'}).locator('input')
await sel.nth(0).fill('300'); await sel.nth(0).press('Enter')
await sel.nth(1).fill('200'); await sel.nth(1).press('Enter')
await sel.nth(2).fill('660'); await sel.nth(2).press('Enter')
await sel.nth(3).fill('200'); await sel.nth(3).press('Enter')
await page.waitForTimeout(200)
// Add second segment 1e-10 lower via copy-paste of another segment drag then exact values.
await page.locator('.card').filter({hasText:'关卡'}).locator('.tool',{hasText:'新线段'}).click()
await drag(300,210,660,210)
await page.mouse.click((await d2s(480,210)).x,(await d2s(480,210)).y); await page.waitForTimeout(200)
const sel2 = page.locator('.card').filter({hasText:'选中：线段'}).locator('input')
await sel2.nth(0).fill('300'); await sel2.nth(0).press('Enter')
await sel2.nth(1).fill('200.0000000001'); await sel2.nth(1).press('Enter')
await sel2.nth(2).fill('660'); await sel2.nth(2).press('Enter')
await sel2.nth(3).fill('200.0000000001'); await sel2.nth(3).press('Enter')
await page.waitForTimeout(200)
await page.locator('.card').filter({hasText:'关卡'}).locator('.tool',{hasText:'选择 / 拖动'}).click()
// Launch
await page.locator('button',{hasText:'发射'}).first().click()
await page.waitForTimeout(1500)
const pill = await page.locator('.toolbar .phase-pill').first().textContent()
console.log('pill:', pill)
const banner = await page.locator('.reason').filter({hasText:'接触未定'}).count()
const undetText = await page.locator('.reason').filter({hasText:'接触未定'}).first().textContent().catch(()=>'')
console.log('undetermined block:', banner, (undetText??'').slice(0,200))
// Contact log should show zero auto-chosen bounces; candidate list shown.
const cands = await page.locator('.cand').count()
console.log('candidates:', cands)
// Contact log 待发射? Check contacts count.
const contacts = await page.locator('.contact-list .contact').count()
console.log('contacts:', contacts)
console.log('errors:', errors.length)
await browser.close()
