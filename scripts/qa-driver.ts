/**
 * Human-like QA driver. Holds one Chromium page and exposes only what a person
 * has: a screen (screenshots), a mouse (coordinates) and a keyboard.
 *
 * Start:   bun scripts/qa-driver.ts serve <port> <outDir> [width] [height] [locale] [timezoneId] [touch]
 *          `touch` enables Playwright hasTouch, so the page sees a coarse
 *          primary pointer (pointer-coarse rules apply) instead of a fine one.
 *          `scheme` is `light` or `dark`: the theme the page is given, dark by
 *          default, so a capture can prove both.
 * Control: curl -s localhost:<port>/<command>?...
 *   /goto?url=...          type a URL in the address bar
 *   /click?x=..&y=..       left click at viewport coordinates
 *   /dblclick?x=..&y=..    double click
 *   /rclick?x=..&y=..      right click
 *   /move?x=..&y=..        hover
 *   /drag?x1=..&y1=..&x2=..&y2=..
 *   /hold?x1=..&y1=..&x2=..&y2=..  press, move, and keep holding (mid-drag shot)
 *   /up                          release the held mouse button
 *   /type?text=...         type text with the keyboard
 *   /key?k=Enter           press a key or chord (Escape, Tab, Shift+Tab, Control+k ...)
 *   /scroll?dy=400&x=..&y=..  mouse wheel at a point
 *   /resize?w=..&h=..      change the window size
 *   /back                  browser back button
 *   /reload                browser reload (F5 via /key does not reload headless Chromium)
 *   /shot?name=step-01     screenshot, returns the PNG path (read it to see the screen)
 *   /zoom?x=..&y=..&w=..&h=..  full-resolution crop of a viewport region with a 20 px grid
 *                          labelled in viewport coordinates, to aim at small controls
 * Every action returns a fresh screenshot path after the page settles.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { chromium } from '@playwright/test'

const [
    ,
    ,
    mode,
    portArg,
    outDir,
    w = '1440',
    h = '900',
    locale = 'fr-FR',
    timezoneId = 'UTC',
    touch,
    scheme = 'dark',
] = process.argv
if (mode !== 'serve' || !portArg || !outDir) {
    console.error(
        'usage: bun scripts/qa-driver.ts serve <port> <outDir> [width] [height] [locale] [timezoneId] [touch] [scheme]'
    )
    process.exit(2)
}
const serverPort: string = portArg ?? ''
const screenshotDirectory: string = outDir ?? ''
mkdirSync(screenshotDirectory, { recursive: true })
const browser = await chromium.launch({ args: ['--disable-gpu'] })
const context = await browser.newContext({
    viewport: { width: Number(w), height: Number(h) },
    locale,
    timezoneId,
    colorScheme: scheme === 'light' ? 'light' : 'dark',
    hasTouch: touch === 'touch',
})
let page = await context.newPage()
context.on('page', p => {
    page = p
})
let counter = 0

async function layoutSignature() {
    return page
        .evaluate(() => {
            const boxes = [...document.body.querySelectorAll('header, main, [data-slot]')]
                .slice(0, 24)
                .map(element => {
                    const rect = element.getBoundingClientRect()
                    return [Math.round(rect.y), Math.round(rect.height)]
                })
            return JSON.stringify([document.documentElement.scrollHeight, boxes])
        })
        .catch(() => '')
}

async function settle() {
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    // Cap the network wait: long-lived connections (realtime sockets) may
    // never reach network idle, and the layout check below is the real gate.
    await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {})
    // Screenshot only once the layout stops moving, so the coordinates a
    // tester reads off the shot still hold when the tap lands.
    let previous = await layoutSignature()
    for (let attempt = 0; attempt < 20; attempt++) {
        await page.waitForTimeout(120)
        const current = await layoutSignature()
        if (current === previous) return
        previous = current
    }
}
async function zoom(x: number, y: number, width: number, height: number) {
    counter += 1
    const file = join(screenshotDirectory, `${String(counter).padStart(3, '0')}-zoom.png`)
    // A coordinate grid drawn over the page, removed right after the capture, lets the
    // tester read exact viewport positions from the magnified crop.
    await page.evaluate(
        ([gx, gy, gw, gh]) => {
            const layer = document.createElement('div')
            layer.id = '__qa_zoom_grid'
            layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
            for (let vx = Math.floor(gx / 20) * 20; vx <= gx + gw; vx += 20) {
                const line = document.createElement('div')
                line.style.cssText = `position:fixed;top:${gy}px;left:${vx}px;width:1px;height:${gh}px;background:rgba(255,0,0,.45)`
                layer.append(line)
                const label = document.createElement('div')
                label.textContent = String(vx)
                label.style.cssText = `position:fixed;top:${gy}px;left:${vx + 1}px;font:8px monospace;color:red`
                layer.append(label)
            }
            for (let vy = Math.floor(gy / 20) * 20; vy <= gy + gh; vy += 20) {
                const line = document.createElement('div')
                line.style.cssText = `position:fixed;left:${gx}px;top:${vy}px;height:1px;width:${gw}px;background:rgba(255,0,0,.45)`
                layer.append(line)
                const label = document.createElement('div')
                label.textContent = String(vy)
                label.style.cssText = `position:fixed;left:${gx}px;top:${vy + 1}px;font:8px monospace;color:red`
                layer.append(label)
            }
            document.body.append(layer)
        },
        [x, y, width, height] as const
    )
    await page.screenshot({ path: file, clip: { x, y, width, height } })
    await page.evaluate(() => document.getElementById('__qa_zoom_grid')?.remove())
    return file
}

async function shot(name?: string) {
    counter += 1
    const file = join(
        screenshotDirectory,
        `${String(counter).padStart(3, '0')}${name ? `-${name}` : ''}.png`
    )
    await page.screenshot({ path: file })
    return file
}

Bun.serve({
    port: Number(serverPort),
    hostname: '127.0.0.1',
    idleTimeout: 120,
    async fetch(request) {
        const url = new URL(request.url)
        const q = (k: string) => url.searchParams.get(k) ?? ''
        const n = (k: string) => Number(q(k))
        try {
            switch (url.pathname) {
                case '/goto':
                    await page.goto(q('url'))
                    break
                case '/click':
                    await page.mouse.click(n('x'), n('y'))
                    break
                case '/dblclick':
                    await page.mouse.dblclick(n('x'), n('y'))
                    break
                case '/rclick':
                    await page.mouse.click(n('x'), n('y'), { button: 'right' })
                    break
                case '/move':
                    await page.mouse.move(n('x'), n('y'))
                    break
                case '/drag':
                    await page.mouse.move(n('x1'), n('y1'))
                    await page.mouse.down()
                    await page.mouse.move(n('x2'), n('y2'), { steps: 12 })
                    await page.mouse.up()
                    break
                case '/hold':
                    await page.mouse.move(n('x1'), n('y1'))
                    await page.mouse.down()
                    await page.mouse.move(n('x2'), n('y2'), { steps: 12 })
                    break
                case '/up':
                    await page.mouse.up()
                    break
                case '/type':
                    await page.keyboard.type(q('text'), { delay: 20 })
                    break
                case '/key':
                    await page.keyboard.press(q('k'))
                    break
                case '/scroll':
                    if (url.searchParams.has('x')) await page.mouse.move(n('x'), n('y'))
                    await page.mouse.wheel(0, n('dy'))
                    break
                case '/resize':
                    await page.setViewportSize({ width: n('w'), height: n('h') })
                    break
                case '/back':
                    await page.goBack().catch(() => {})
                    break
                case '/reload':
                    await page.reload()
                    break
                case '/shot':
                    await settle()
                    return new Response(`${await shot(q('name') || undefined)}\n`)
                case '/zoom':
                    await settle()
                    return new Response(
                        `${await zoom(n('x'), n('y'), n('w') || 200, n('h') || 120)}\n`
                    )
                default:
                    return new Response('unknown command\n', { status: 404 })
            }
            await settle()
            return new Response(`${await shot()}\n`)
        } catch (error) {
            return new Response(`error: ${(error as Error).message}\n${await shot('error')}\n`, {
                status: 500,
            })
        }
    },
})
console.log(
    `QA driver on http://127.0.0.1:${serverPort}, timezone ${timezoneId}, screenshots in ${screenshotDirectory}`
)
