// Runs inside the browser image, against its own Chromium: which tabs may
// sleep, and what a sleeping tab gets back when it is shown again.
// cspell:ignore contenteditable
import { openProfile } from '/app/profiles.mjs'

const assert = (ok, what) => {
    if (!ok) throw new Error('Sleeping tabs: ' + what)
}
const profile = await openProfile('f'.repeat(64), Buffer.alloc(32, 7), 5, {})
const tracker = profile.pageTracker
const context = tracker.current.context()
await context.route('https://sleep.example/**', route =>
    route.fulfill({
        contentType: 'text/html',
        body: `<title>${new URL(route.request().url()).pathname}</title><body style="height:5000px"><input id=field><div contenteditable id=note></div><input type=radio id=look><form><input type=checkbox id=agree><button>Send</button></form><script>window.seen = sessionStorage.step</script>`,
    })
)
const open = async path => {
    const page = await context.newPage()
    await page.goto('https://sleep.example' + path)
    return page
}
const idle = await open('/idle?tab=1')
await idle.check('#look')
await idle.evaluate(() => {
    sessionStorage.step = 'three'
    scrollTo(0, 900)
})
const typed = await open('/typed')
await typed.fill('#field', 'half a sentence')
const written = await open('/written')
await written.fill('#note', 'a draft')
const ticked = await open('/ticked')
await ticked.check('#agree')
const waiting = await open('/waiting')
const [popup] = await Promise.all([
    context.waitForEvent('page'),
    waiting.evaluate(() => {
        window.open('https://sleep.example/popup')
    }),
])
await popup.waitForLoadState()
const front = await open('/front')
tracker.setCurrent(front)
const closed = await tracker.sleepIdlePages({ idleMs: 0 })
const left = tracker
    .listPages()
    .map(page => page.url())
    .filter(url => url !== 'about:blank')
    .map(url => new URL(url).pathname)
    .sort()
assert(closed === 1 && idle.isClosed(), 'closed ' + closed + ', left ' + left)
assert(left.join() === '/front,/popup,/ticked,/typed,/waiting,/written', 'left ' + left)
const awake = await tracker.showByUrl('https://sleep.example/idle?tab=1')
const state = await awake.evaluate(() => ({
    seen: window.seen,
    step: sessionStorage.step,
    y: scrollY,
    screen: [screen.width, screen.height].join('x'),
    hover: matchMedia('(hover: hover)').matches,
}))
assert(tracker.current === awake, 'the tab shown is not the current one')
assert(state.seen === 'three' && state.y === 900, JSON.stringify(state))
assert(state.screen === '1366x900' && state.hover, JSON.stringify(state))
await awake.evaluate(() => sessionStorage.clear())
await awake.reload()
assert(
    (await awake.evaluate(() => window.seen)) === undefined,
    'old storage came back after a reload'
)
await profile.close({ save: false })
console.log('SLEEP_OK ' + JSON.stringify(state))
process.exit(0)
