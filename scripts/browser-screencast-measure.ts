import { readFile, readdir } from 'node:fs/promises'
// cspell:ignore taskset
// Real-Chromium screencast measurement and soak for SPEC-022 PR 1.
//
// Launches a local Chromium, serves live, scrolling and idle pages, streams
// them through the real sidecar hub over its WebSocket, and reports frame
// counts, bytes, Chromium RSS and CPU. The default run alternates active
// scrolling with idle pages for ten minutes in total. Set
// POSTDOT_SOAK_TOTAL_SECONDS for a shorter smoke run, and pin the process
// with taskset -c 0,1 to reproduce the 2 vCPU budget.
import { createServer } from 'node:http'
import { type AddressInfo } from 'node:net'
import { join } from 'node:path'

import { chromium } from '@playwright/test'
import WebSocket from 'ws'

import { createProfileControl } from '../containers/postdot-browser/control.mjs'
import { createProfiles } from '../containers/postdot-browser/profiles.mjs'
import { createBrowserServer } from '../containers/postdot-browser/server.mjs'

const marker = 'postdot-soak-marker'
const token = 'soak-token-at-least-32-characters-long'
const profileId = 'c'.repeat(64)
const profileKey = 'd'.repeat(64)
const totalSeconds = Number(process.env.POSTDOT_SOAK_TOTAL_SECONDS ?? 600)
if (!Number.isFinite(totalSeconds) || totalSeconds < 30) {
    throw new Error('POSTDOT_SOAK_TOTAL_SECONDS must be at least 30')
}
const warmupMs = Math.max(5_000, totalSeconds * 0.02 * 1000)
const activeMs = totalSeconds * 0.1 * 1000
const idleMs = totalSeconds * 0.15 * 1000
const cycles = 4

function pageHtml(kind: string): string {
    if (kind === 'idle') {
        return '<title>idle</title><h1 style="font-size:48px">Static idle page</h1><p>Nothing moves here.</p>'
    }
    if (kind === 'live') {
        return `<title>live</title><h1 id=n style="font-size:64px">0</h1>
<script>let n=0;setInterval(()=>{n++;document.getElementById('n').textContent=String(n)},100)</script>`
    }
    const rows = Array.from(
        { length: 300 },
        (_, index) =>
            `<p style="font-size:24px">Row ${index} of the scrolling page with enough text to paint.</p>`
    ).join('')
    return `<title>scroll</title><h1 style="font-size:40px">Scrolling page</h1>${rows}`
}

interface FrameRecord {
    readonly seq: number
    readonly kind: string
    readonly width: number
    readonly height: number
    readonly bytes: number
    readonly at: number
}

async function processTreeStats() {
    // Chromium children rewrite their argv, so command-line matching only
    // finds the browser process. Walk the tree by parent pid instead.
    const names = (await readdir('/proc').catch(() => [])).filter(name => /^\d+$/.test(name))
    let rootPid = ''
    const parents = new Map<string, string>()
    const stats = new Map<string, string>()
    for (const name of names) {
        const base = join('/proc', name)
        const stat = await readFile(join(base, 'stat'), 'utf8').catch(() => '')
        if (!stat) continue
        stats.set(name, stat)
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)
        // Fields after comm start at state; ppid follows it.
        if (fields[1]) parents.set(name, fields[1])
        if (!rootPid) {
            const cmdline = await readFile(join(base, 'cmdline'), 'utf8').catch(() => '')
            if (cmdline.includes(marker)) rootPid = name
        }
    }
    if (!rootPid) return { rssKb: 0, ticks: 0, count: 0 }
    const tree = new Set<string>([rootPid])
    let grew = true
    while (grew) {
        grew = false
        for (const [pid, ppid] of parents) {
            if (tree.has(ppid) && !tree.has(pid)) {
                tree.add(pid)
                grew = true
            }
        }
    }
    let rssKb = 0
    let ticks = 0
    for (const pid of tree) {
        const base = join('/proc', pid)
        const status = await readFile(join(base, 'status'), 'utf8').catch(() => '')
        const rssLine = status.split('\n').find(line => line.startsWith('VmRSS:'))
        if (rssLine) rssKb += Number(rssLine.split(/\s+/)[1] ?? 0)
        const fields = (stats.get(pid) ?? '')
            .slice((stats.get(pid) ?? '').lastIndexOf(')') + 2)
            .split(/\s+/)
        // After comm, utime and stime sit at offsets 11 and 12.
        ticks += Number(fields[11] ?? 0) + Number(fields[12] ?? 0)
    }
    return { rssKb, ticks, count: tree.size }
}

function ticksPerSecond(): number {
    return 100
}

async function launchBrowser() {
    const configured = process.env.POSTDOT_BROWSER_CHROMIUM
    const candidates: (string | undefined)[] = configured
        ? [configured]
        : [undefined, '/usr/bin/chromium']
    let lastError: unknown
    for (const executablePath of candidates) {
        try {
            const browser = await chromium.launch({
                executablePath,
                headless: true,
                args: ['--no-sandbox', '--disable-dev-shm-usage', `--${marker}`],
            })
            return { browser, executablePath: executablePath ?? 'playwright registry' }
        } catch (error) {
            lastError = error
        }
    }
    throw lastError
}

const site = createServer((request, response) => {
    const kind = new URL(request.url ?? '/', 'http://127.0.0.1').pathname.slice(1) || 'idle'
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end(pageHtml(kind))
})
await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
const sitePort = (site.address() as AddressInfo).port

const { browser, executablePath } = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

const control = createProfileControl()
const profiles = createProfiles({
    isProtected: (id: string) => control.hasActiveLease(id),
    openProfile: async (_id: string, _key: Buffer, slot: number) => ({
        slot,
        lastUsed: Date.now(),
        isAlive: () => true,
        getPage: async () => page,
        close: async () => {},
    }),
})
const sidecar = createBrowserServer({ secret: token, profiles, control })
await new Promise<void>((resolve, reject) => {
    sidecar.once('error', reject)
    sidecar.listen(0, '127.0.0.1', () => resolve())
})
const sidecarPort = (sidecar.address() as AddressInfo).port

const frames: FrameRecord[] = []
const metaBySeq = new Map<number, { kind: string; width: number; height: number }>()
let pendingMeta: { seq: number } | null = null
let streamState: Record<string, unknown> | null = null
const socket = new WebSocket(`ws://127.0.0.1:${sidecarPort}/stream`, {
    headers: { authorization: `Bearer ${token}` },
})
socket.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
        const seq = data.readUInt32LE(0)
        const meta = pendingMeta && pendingMeta.seq === seq ? metaBySeq.get(seq) : undefined
        frames.push({
            seq,
            kind: meta?.kind ?? 'screencast',
            width: meta?.width ?? 0,
            height: meta?.height ?? 0,
            bytes: data.byteLength - 4,
            at: Date.now(),
        })
        socket.send(JSON.stringify({ type: 'ack', seq }))
        pendingMeta = null
        return
    }
    const message = JSON.parse(data.toString()) as Record<string, unknown>
    if (message.type === 'frame') {
        pendingMeta = { seq: Number(message.seq) }
        metaBySeq.set(Number(message.seq), {
            kind: String(message.kind),
            width: Number(message.width),
            height: Number(message.height),
        })
    } else if (message.type === 'state') {
        streamState = message
    } else if (message.type === 'error') {
        console.error('stream error', message.code, message.message)
    }
})
await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
})
socket.send(JSON.stringify({ type: 'attach', id: profileId, profileKey }))
await new Promise(resolve => setTimeout(resolve, 300))

async function sampleCpu(
    windowMs: number
): Promise<{ rssMb: number; cpuPercentOfBudget: number; processes: number }> {
    const before = await processTreeStats()
    await new Promise(resolve => setTimeout(resolve, windowMs))
    const after = await processTreeStats()
    const elapsed = windowMs / 1000
    const coresUsed = (after.ticks - before.ticks) / ticksPerSecond() / elapsed
    return {
        rssMb: Math.round((after.rssKb / 1024) * 10) / 10,
        cpuPercentOfBudget: Math.round((coresUsed / 2) * 1000) / 10,
        processes: after.count,
    }
}

const phaseStats: Record<string, unknown>[] = []
const startedAt = Date.now()

async function runActive(label: string, durationMs: number) {
    const frameStart = frames.length
    const byteStart = frames.reduce((sum, frame) => sum + frame.bytes, 0)
    const cpuPromise = sampleCpu(durationMs)
    const scrollPage = label.includes('scroll')
    // Realistic phases wheel at a human cadence (one notch about every
    // 150 ms). Stress phases wheel at display cadence (16 ms) to prove
    // the 30 fps delivery cap; they are reported separately.
    const cadenceMs = label.includes('stress') ? 16 : 150
    const doResizeChecks = label === 'warmup'
    if (doResizeChecks) {
        socket.send(
            JSON.stringify({ type: 'resize', width: 420, height: 320, dpr: 1, mobile: true })
        )
    }
    const deadline = Date.now() + durationMs
    const phaseStartedAt = Date.now()
    let restoredSize = !doResizeChecks
    let scrollTick = 0
    while (Date.now() < deadline) {
        if (scrollPage) {
            // Alternating direction keeps the phase scrolling without
            // settling at either end of the page.
            await page.mouse.wheel(0, scrollTick % 2 === 0 ? 600 : -600).catch(() => {})
            scrollTick++
        }
        if (doResizeChecks && !restoredSize && Date.now() - phaseStartedAt > 2_500) {
            restoredSize = true
            // Desktop panel: the viewport follows the panel, so real frames
            // arrive at the desktop capture size. The earlier 420 px step
            // keeps the fixed phone viewport under the amended rule.
            socket.send(JSON.stringify({ type: 'resize', width: 1440, height: 900, dpr: 1 }))
        }
        await new Promise(resolve => setTimeout(resolve, scrollPage ? cadenceMs : 150))
    }
    const cpu = await cpuPromise
    const phaseFrames = frames.slice(frameStart)
    const phaseBytes = frames.reduce((sum, frame) => sum + frame.bytes, 0) - byteStart
    phaseStats.push({
        label,
        seconds: Math.round(durationMs / 100) / 10,
        frames: phaseFrames.length,
        screencastFrames: phaseFrames.filter(frame => frame.kind === 'screencast').length,
        stillFrames: phaseFrames.filter(frame => frame.kind === 'still').length,
        bytes: phaseBytes,
        avgFps: Math.round((phaseFrames.length / (durationMs / 1000)) * 10) / 10,
        avgFrameBytes: phaseFrames.length ? Math.round(phaseBytes / phaseFrames.length) : 0,
        widths: [...new Set(phaseFrames.map(frame => frame.width))].sort((a, b) => a - b),
        ...cpu,
    })
    console.log(JSON.stringify(phaseStats[phaseStats.length - 1]))
}

async function runIdle(label: string, durationMs: number) {
    await page.goto(`http://127.0.0.1:${sitePort}/idle`, { waitUntil: 'load' }).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, 400))
    const frameStart = frames.length
    const markAt = Date.now() + 3_000
    const cpuPromise = sampleCpu(durationMs)
    const deadline = Date.now() + durationMs
    while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 500))
    }
    const cpu = await cpuPromise
    const phaseFrames = frames.slice(frameStart)
    const afterSettle = phaseFrames.filter(frame => frame.at >= markAt)
    phaseStats.push({
        label,
        seconds: Math.round(durationMs / 100) / 10,
        frames: phaseFrames.length,
        screencastAfterSettle: afterSettle.filter(frame => frame.kind === 'screencast').length,
        stillFrames: phaseFrames.filter(frame => frame.kind === 'still').length,
        bytes: phaseFrames.reduce((sum, frame) => sum + frame.bytes, 0),
        ...cpu,
    })
    console.log(JSON.stringify(phaseStats[phaseStats.length - 1]))
}

try {
    await page.goto(`http://127.0.0.1:${sitePort}/live`, { waitUntil: 'load' })
    await runActive('warmup', warmupMs)
    const warmupRss = (phaseStats[phaseStats.length - 1]?.rssMb as number) ?? 0

    // Sustained-scroll measurements at the two panel pixel ratios. The
    // dpr 2 panel must stay within the 1600 px frame cap.
    await page.goto(`http://127.0.0.1:${sitePort}/scroll`, { waitUntil: 'load' })
    socket.send(JSON.stringify({ type: 'resize', width: 1440, height: 900, dpr: 1 }))
    await new Promise(resolve => setTimeout(resolve, 300))
    await runActive('measure-scroll-dpr1', activeMs)
    socket.send(JSON.stringify({ type: 'resize', width: 1440, height: 900, dpr: 2 }))
    await new Promise(resolve => setTimeout(resolve, 300))
    await runActive('measure-scroll-dpr2', activeMs)

    for (let cycle = 1; cycle <= cycles; cycle++) {
        await page.goto(`http://127.0.0.1:${sitePort}/scroll`, { waitUntil: 'load' })
        await runActive(`active-scroll-${cycle}`, activeMs)
        await runIdle(`idle-${cycle}`, idleMs)
    }

    // Stress case, reported separately: display-cadence wheel drive must
    // still deliver at most the 30 fps cap.
    await page.goto(`http://127.0.0.1:${sitePort}/scroll`, { waitUntil: 'load' })
    await runActive('stress-scroll', activeMs)

    const endStats = await processTreeStats()
    const totalBytes = frames.reduce((sum, frame) => sum + frame.bytes, 0)
    let previousSeq = 0
    let contiguous = true
    for (const frame of frames) {
        if (frame.seq !== previousSeq + 1) contiguous = false
        previousSeq = frame.seq
    }
    const summary = {
        totalSecondsConfigured: totalSeconds,
        elapsedSeconds: Math.round((Date.now() - startedAt) / 100) / 10,
        browserVersion: browser.version(),
        executablePath,
        cpuAffinity: await readFile('/proc/self/status', 'utf8')
            .then(text => text.split('\n').find(line => line.startsWith('Cpus_allowed')) ?? '')
            .catch(() => ''),
        totalFrames: frames.length,
        screencastFrames: frames.filter(frame => frame.kind === 'screencast').length,
        stillFrames: frames.filter(frame => frame.kind === 'still').length,
        totalBytes,
        sequencesContiguous: contiguous,
        rssMbWarmup: warmupRss,
        rssMbEnd: Math.round((endStats.rssKb / 1024) * 10) / 10,
        chromiumProcessesEnd: endStats.count,
        finalStateCapture: (streamState as { capture?: unknown } | null)?.capture,
        phases: phaseStats,
    }
    console.log('SOAK_SUMMARY ' + JSON.stringify(summary))

    const assertions: string[] = []
    const activePhases = phaseStats.filter(phase => String(phase.label).startsWith('active'))
    if (frames.length < 50) assertions.push('too few frames overall')
    if (activePhases.some(phase => Number(phase.frames) < 10)) {
        assertions.push('an active phase produced too few frames')
    }
    if (
        phaseStats.some(
            phase =>
                String(phase.label).startsWith('idle') && Number(phase.screencastAfterSettle) !== 0
        )
    ) {
        assertions.push('idle page kept producing screencast frames after settle')
    }
    if (
        phaseStats.some(
            phase => String(phase.label).startsWith('idle') && Number(phase.stillFrames) > 2
        )
    ) {
        assertions.push('idle page produced repeated still frames')
    }
    const warmup = phaseStats.find(phase => phase.label === 'warmup')
    const warmupWidths = Array.isArray(warmup?.widths) ? (warmup.widths as number[]) : []
    if (!warmupWidths.includes(1440)) {
        assertions.push('desktop resize did not produce 1440px frames on real Chromium')
    }
    const stressPhase = phaseStats.find(phase => phase.label === 'stress-scroll')
    if (stressPhase && Number(stressPhase.avgFps) > 32) {
        assertions.push('stress cadence delivered beyond the 30 fps cap')
    }
    const dpr2Phase = phaseStats.find(phase => phase.label === 'measure-scroll-dpr2')
    const dpr2Widths = Array.isArray(dpr2Phase?.widths) ? (dpr2Phase.widths as number[]) : []
    if (dpr2Widths.some(width => width > 1600)) {
        assertions.push('dpr 2 frames did not stay within the 1600px cap')
    }
    if (!contiguous) assertions.push('frame sequences are not contiguous')
    if (summary.rssMbEnd > warmupRss * 1.3 + 50) {
        assertions.push('RSS grew beyond the soak bound')
    }
    if (assertions.length > 0) {
        console.error('SOAK ASSERTIONS FAILED ' + assertions.join('; '))
        process.exitCode = 1
    } else {
        console.log('SOAK ASSERTIONS PASSED')
    }
} finally {
    socket.terminate()
    sidecar.close()
    await profiles.stop().catch(() => {})
    await browser.close().catch(() => {})
    site.close()
}
