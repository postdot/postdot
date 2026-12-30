import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isIP, connect as netConnect } from 'node:net'
import { resolve } from 'node:path'

const repositoryRoot = resolve(import.meta.dir, '..')
const runId = randomUUID().replaceAll('-', '').slice(0, 12)
const suppliedImage = process.env.POSTDOT_BROWSER_TEST_IMAGE
const imageTag = suppliedImage ?? `postdot-browser-verify:${runId}`
const containerName = `postdot-browser-verify-${runId}`
const isolatedContainerName = `postdot-browser-verify-isolated-${runId}`
const isolatedVolumeName = `postdot-browser-verify-isolated-vol-${runId}`
const failLoudContainerName = `postdot-browser-fail-loud-${runId}`

// Shared mode runs one `chromium-headless-shell` under `/run/chromium/shared-*` with one isolated
// BrowserContext per profile; isolated mode runs one Chromium per profile under `profile-*`.
// A second client sees the pages of all contexts in the default one, next to a blank page that
// belongs to nobody. In shared mode only the pages of a context of their own are kept.
// No apostrophe in it: a shell reads it between quotes.
const cdpConnectContextSnippet = `
    const dir = fs.readdirSync("/run/chromium").find(name => name.startsWith("shared-") || name.startsWith("profile-"));
    if (!dir) throw new Error("No shared-* or profile-* directory in /run/chromium");
    const port = fs.readFileSync(path.join("/run/chromium", dir, "data", "DevToolsActivePort"), "utf8").split("\\n")[0];
    const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
    const root = await browser.newBrowserCDPSession();
    let mine = [];
    for (let attempt = 0; attempt < 100 && mine.length === 0; attempt++) {
        if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 50));
        const own = new Set((await root.send("Target.getBrowserContexts")).browserContextIds);
        for (const page of browser.contexts().flatMap(item => item.pages())) {
            const session = await page.context().newCDPSession(page);
            const { targetInfo } = await session.send("Target.getTargetInfo");
            await session.detach();
            if (dir.startsWith("profile-") || own.has(targetInfo.browserContextId)) mine.push(page);
        }
    }
    if (mine.length === 0) throw new Error("No page of a person in " + dir);
    const context = { pages: () => mine };
`
const controlNetwork = `postdot-browser-ctrl-${runId}`
const egressNetwork = `postdot-browser-egress-${runId}`
const token = randomBytes(32).toString('hex')
const profileId = randomBytes(32).toString('hex')
const profileKey = randomBytes(32).toString('hex')
const primaryClientId = `verify-tab-a-${runId}`
const secondaryClientId = `verify-tab-b-${runId}`

interface ControlSnapshot {
    state?: string
    ownedByCaller?: boolean
    leaseTimeoutMs?: number
    leaseExpiresAt?: number | null
    pauseReason?: string | null
    busy?: boolean
    busyInOtherConversation?: boolean
}

function readControl(body: Record<string, unknown>): ControlSnapshot {
    const control = body.control
    if (typeof control !== 'object' || control === null) return {}
    return control as ControlSnapshot
}

function assertAuthoritativeOrigin(
    label: string,
    body: Record<string, unknown>,
    expected: { origin: string; security: 'https' | 'http' | 'other' }
): void {
    if (
        body.origin !== expected.origin ||
        body.security !== expected.security ||
        typeof body.url !== 'string' ||
        body.url.length === 0
    ) {
        throw new Error(
            `Expected ${label} authoritative origin ${JSON.stringify(expected)}, got: ${JSON.stringify(
                {
                    url: body.url,
                    origin: body.origin,
                    security: body.security,
                }
            )}`
        )
    }
}

interface DockerResult {
    status: number | null
    stdout: string
    stderr: string
}

function runDockerRaw(args: readonly string[]): DockerResult {
    const result = spawnSync('docker', args, {
        cwd: repositoryRoot,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
    })
    if (result.error !== undefined) throw result.error
    return {
        status: result.status,
        stdout: result.stdout.trim(),
        stderr: result.stderr.trim(),
    }
}

function runDocker(args: readonly string[], allowFailure = false): string {
    const result = runDockerRaw(args)
    if (!allowFailure && result.status !== 0) {
        throw new Error(
            `docker ${args[0]} failed (${result.status}): ${result.stderr || result.stdout}`
        )
    }
    return result.stdout
}

function execInContainer(script: string): string {
    return runDocker(['exec', containerName, '/bin/sh', '-eu', '-c', script])
}

function readContainerState(name: string): {
    status: string
    running: boolean
    exitCode: number
    oomKilled: boolean
    error: string
} | null {
    const res = runDockerRaw([
        'inspect',
        name,
        '--format',
        '{{.State.Status}}|{{.State.Running}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{.State.Error}}',
    ])
    if (res.status !== 0 || !res.stdout) return null
    const [status = '', running = 'false', exitCode = '0', oomKilled = 'false', ...rest] =
        res.stdout.split('|')
    return {
        status,
        running: running === 'true',
        exitCode: Number(exitCode),
        oomKilled: oomKilled === 'true',
        error: rest.join('|'),
    }
}

function readHostAppArmorSysctl(): string {
    try {
        return readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim()
    } catch {
        return 'unavailable'
    }
}

function printContainerDiagnostics(name: string): void {
    const state = readContainerState(name)
    const logs = runDockerRaw(['logs', name])
    const networks = runDockerRaw([
        'inspect',
        name,
        '--format',
        '{{json .NetworkSettings.Networks}}',
    ])
    const securityOptions = runDockerRaw(['info', '--format', '{{json .SecurityOptions}}'])
    console.error(`[browser-verify] --- Diagnostics for ${name} ---`)
    console.error(`[browser-verify] Host docker SecurityOptions: ${securityOptions.stdout}`)
    console.error(
        `[browser-verify] Host kernel.apparmor_restrict_unprivileged_userns: ${readHostAppArmorSysctl()}`
    )
    console.error(`[browser-verify] Container state: ${JSON.stringify(state)}`)
    console.error(`[browser-verify] Container networks: ${networks.stdout}`)
    if (logs.stdout) {
        console.error(`[browser-verify] Container stdout:\n${logs.stdout}`)
    }
    if (logs.stderr) {
        console.error(`[browser-verify] Container stderr:\n${logs.stderr}`)
    }
    if (!logs.stdout && !logs.stderr) {
        console.error('[browser-verify] Container logs: <empty>')
    }
    if (state?.running) {
        const netAndProcs = runDockerRaw([
            'exec',
            name,
            'node',
            '-e',
            'const os=require("node:os"),fs=require("node:fs"); const procs=[]; for (const e of fs.readdirSync("/proc")) { if (!/^\\d+$/.test(e)) continue; try { const cmd=fs.readFileSync("/proc/"+e+"/cmdline","utf8").replace(/\\0/g," ").trim(); const st=fs.readFileSync("/proc/"+e+"/status","utf8"); procs.push({pid:e,uid:/^Uid:\\s+(\\d+)/m.exec(st)?.[1],capBnd:/^CapBnd:\\s+(\\S+)/m.exec(st)?.[1],cmd}); } catch {} } console.log(JSON.stringify({interfaces:os.networkInterfaces(),procs}));',
        ])
        if (netAndProcs.stdout) {
            console.error(`[browser-verify] In-container interfaces/procs: ${netAndProcs.stdout}`)
        }
    }
    console.error(`[browser-verify] --- End diagnostics ---`)
}

function resolveAppArmorSecurityOpt(image: string): string | undefined {
    const explicit = process.env.POSTDOT_BROWSER_APPARMOR_PROFILE?.trim()
    if (explicit) return `apparmor=${explicit}`

    const info = runDockerRaw(['info', '--format', '{{json .SecurityOptions}}'])
    if (!info.stdout.includes('apparmor')) return undefined

    const probe = runDockerRaw([
        'run',
        '--rm',
        '--security-opt',
        'apparmor=postdot-browser',
        '--entrypoint',
        '/bin/true',
        image,
    ])
    if (probe.status === 0) return 'apparmor=postdot-browser'
    return undefined
}

async function sendCommand(
    controlIp: string,
    action: string,
    input: Record<string, unknown> = {},
    actor: 'studio' | 'assistant' = 'studio'
): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`http://${controlIp}:8080/command`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
        },
        body: JSON.stringify({
            id: profileId,
            profileKey,
            actor,
            action,
            ...input,
        }),
        signal: AbortSignal.timeout(25_000),
    })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { status: response.status, body }
}

async function waitForControlServer(controlIp: string): Promise<void> {
    const deadline = Date.now() + 20_000
    let lastError = 'no response'
    while (Date.now() < deadline) {
        const state = readContainerState(containerName)
        if (state && !state.running) {
            throw new Error(
                `postdot-browser exited before binding control server (status=${state.status}, exitCode=${state.exitCode})`
            )
        }
        try {
            const response = await fetch(`http://${controlIp}:8080/health`, {
                signal: AbortSignal.timeout(1_000),
            })
            if (response.status === 401) return
            lastError = `unexpected HTTP status ${response.status}`
        } catch (error) {
            lastError = error instanceof Error ? error.message : String(error)
        }
        await Bun.sleep(100)
    }
    throw new Error(
        `Timed out waiting for postdot-browser control server at ${controlIp}:8080 (last error: ${lastError})`
    )
}

async function assertPortClosed(host: string, port: number): Promise<void> {
    const connected = await new Promise<boolean>(resolvePromise => {
        const socket = netConnect({ host, port })
        socket.setTimeout(1_000)
        socket.once('connect', () => {
            socket.destroy()
            resolvePromise(true)
        })
        socket.once('error', () => {
            socket.destroy()
            resolvePromise(false)
        })
        socket.once('timeout', () => {
            socket.destroy()
            resolvePromise(false)
        })
    })
    if (connected) {
        throw new Error(`Expected ${host}:${port} to refuse connections`)
    }
}

function readContainerMemoryBytes(): number {
    const output = execInContainer(`
if [ -r /sys/fs/cgroup/memory.current ]; then
    cat /sys/fs/cgroup/memory.current
elif [ -r /sys/fs/cgroup/memory/memory.usage_in_bytes ]; then
    cat /sys/fs/cgroup/memory/memory.usage_in_bytes
else
    awk '/^VmRSS:/ { total += $2 } END { print total * 1024 }' /proc/[0-9]*/status 2>/dev/null || echo 0
fi
`)
    return Number(output) || 0
}

let imageBuilt = false
let containerCreated = false
let isolatedCreated = false
let isolatedVolumeCreated = false
let failLoudCreated = false
let controlNetCreated = false
let egressNetCreated = false
let diagnosticsPrinted = false

try {
    if (!suppliedImage) {
        console.log(`[browser-verify] Building ${imageTag}...`)
        runDocker(['build', '-t', imageTag, './containers/postdot-browser'])
        imageBuilt = true
    }

    const imageSizeBytes = Number(
        runDocker(['image', 'inspect', imageTag, '--format', '{{.Size}}'])
    )
    console.log(
        `[browser-verify] Image size: ${(imageSizeBytes / (1024 * 1024)).toFixed(1)} MiB (${imageSizeBytes} bytes)`
    )

    // Sleeping tabs run in a container of their own: they need several pages
    // open at once, and no network.
    const sleepingTabs = runDocker([
        'run',
        '--rm',
        '--network=none',
        '--shm-size=256m',
        '-e',
        'POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true',
        '-v',
        `${resolve(import.meta.dir, 'browser-sleeping-tabs-check.mjs')}:/check.mjs:ro`,
        '--entrypoint',
        'node',
        imageTag,
        '/check.mjs',
    ])
    console.log(`[browser-verify] Sleeping tabs verified: ${sleepingTabs}`)

    // 0. Verify fail-loud startup when Chromium's user-namespace sandbox is blocked (Docker default seccomp).
    const failLoudRun = runDockerRaw([
        'run',
        '--name',
        failLoudContainerName,
        '--init',
        '--cap-drop=ALL',
        '--cap-add=NET_ADMIN',
        '--cap-add=SETUID',
        '--cap-add=SETGID',
        '--cap-add=SETPCAP',
        '--cap-add=CHOWN',
        '--cap-add=DAC_OVERRIDE',
        '--cap-add=FOWNER',
        '-e',
        `POSTDOT_BROWSER_TOKEN=${token}`,
        imageTag,
    ])
    failLoudCreated = true
    const failLoudOutput = `${failLoudRun.stdout}\n${failLoudRun.stderr}`
    if (
        failLoudRun.status === 0 ||
        !failLoudOutput.includes("Chromium's user-namespace sandbox cannot start") ||
        !failLoudOutput.includes('POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true')
    ) {
        throw new Error(
            `Expected postdot-browser to fail loudly when userns sandbox is blocked (exit=${failLoudRun.status}): ${failLoudOutput}`
        )
    }
    runDocker(['rm', '-f', failLoudContainerName], true)
    failLoudCreated = false
    console.log('[browser-verify] Fail-loud sandbox refusal verified')

    runDocker(['network', 'create', '--internal', controlNetwork])
    controlNetCreated = true
    runDocker(['network', 'create', egressNetwork])
    egressNetCreated = true

    const seccompPath = resolve(repositoryRoot, 'containers/postdot-browser/seccomp.json')
    const appArmorOpt = resolveAppArmorSecurityOpt(imageTag)
    if (appArmorOpt) {
        console.log(`[browser-verify] Using security option ${appArmorOpt}`)
    }
    const createArgs = [
        'create',
        '--name',
        containerName,
        '--init',
        '--network',
        `name=${controlNetwork},driver-opt=com.docker.network.endpoint.ifname=control0`,
        '--cap-drop=ALL',
        '--cap-add=NET_ADMIN',
        '--cap-add=SETUID',
        '--cap-add=SETGID',
        '--cap-add=SETPCAP',
        '--cap-add=CHOWN',
        '--cap-add=DAC_OVERRIDE',
        '--cap-add=FOWNER',
        '--security-opt',
        `seccomp=${seccompPath}`,
        ...(appArmorOpt ? ['--security-opt', appArmorOpt] : []),
        '--memory=2g',
        '--cpus=2',
        '--pids-limit=512',
        '--shm-size=256m',
        '--tmpfs',
        '/run/chromium:size=512m,mode=0700,uid=65000,gid=65000',
        '--tmpfs',
        '/tmp:size=64m',
        '-e',
        `POSTDOT_BROWSER_TOKEN=${token}`,
        '-e',
        'POSTDOT_BROWSER_CONTROL_INTERFACE=control0',
        '-e',
        'POSTDOT_BROWSER_BLOCKED_ORIGINS=https://postdot.example.com',
        imageTag,
    ]
    runDocker(createArgs)
    containerCreated = true
    runDocker(['network', 'connect', egressNetwork, containerName])
    runDocker(['start', containerName])

    const controlIp = runDocker([
        'inspect',
        containerName,
        '--format',
        `{{(index .NetworkSettings.Networks "${controlNetwork}").IPAddress}}`,
    ])
    const egressIp = runDocker([
        'inspect',
        containerName,
        '--format',
        `{{(index .NetworkSettings.Networks "${egressNetwork}").IPAddress}}`,
    ])
    if (isIP(controlIp) === 0 || isIP(egressIp) === 0) {
        const state = readContainerState(containerName)
        throw new Error(
            `Missing valid container network IPs (control=${controlIp}, egress=${egressIp}, state=${JSON.stringify(state)})`
        )
    }

    await waitForControlServer(controlIp)
    await assertPortClosed(egressIp, 8080)
    console.log(
        `[browser-verify] Control server bound only on ${controlIp}:8080 (egress ${egressIp}:8080 refused)`
    )

    // 1. Verify non-root processes, cleared bounding set, and stripped token for server.mjs and proxy.mjs.
    const processAudit = execInContainer(`
node -e '
const fs = require("node:fs");
const procs = [];
for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    try {
        const cmdline = fs.readFileSync("/proc/" + entry + "/cmdline", "utf8").replace(/\\0/g, " ").trim();
        const status = fs.readFileSync("/proc/" + entry + "/status", "utf8");
        const uid = /^Uid:\\s+(\\d+)/m.exec(status)?.[1];
        const noNewPrivs = /^NoNewPrivs:\\s+(\\d+)/m.exec(status)?.[1];
        const capBnd = /^CapBnd:\\s+(\\S+)/m.exec(status)?.[1];
        procs.push({ pid: entry, cmdline, uid, noNewPrivs, capBnd });
    } catch {}
}
console.log(JSON.stringify(procs));
'
`)
    const procs = JSON.parse(processAudit) as {
        pid: string
        cmdline: string
        uid: string
        noNewPrivs: string
        capBnd: string
    }[]
    const serverProc = procs.find(p => p.cmdline.includes('/app/server.mjs'))
    const proxyProc = procs.find(p => p.cmdline.includes('/app/proxy.mjs'))
    if (
        !serverProc ||
        serverProc.uid !== '65000' ||
        serverProc.noNewPrivs !== '1' ||
        serverProc.capBnd !== '0000000000000000'
    ) {
        throw new Error(
            `Expected non-root server.mjs (UID 65000, CapBnd=0), got: ${JSON.stringify(serverProc)}`
        )
    }
    if (
        !proxyProc ||
        proxyProc.uid !== '65100' ||
        proxyProc.noNewPrivs !== '1' ||
        proxyProc.capBnd !== '0000000000000000'
    ) {
        throw new Error(
            `Expected non-root proxy.mjs (UID 65100, CapBnd=0), got: ${JSON.stringify(proxyProc)}`
        )
    }
    const proxyHasToken = runDocker([
        'exec',
        '-u',
        '65100:65100',
        containerName,
        'node',
        '-e',
        `const fs = require("node:fs"); const env = fs.readFileSync("/proc/${proxyProc.pid}/environ", "utf8"); console.log(env.includes("POSTDOT_BROWSER_TOKEN=") ? "yes" : "no");`,
    ])
    if (proxyHasToken !== 'no') {
        throw new Error(
            `Expected proxy.mjs environment not to contain POSTDOT_BROWSER_TOKEN, got: ${proxyHasToken}`
        )
    }
    console.log(
        '[browser-verify] Non-root server (65000) and proxy (65100, CapBnd=0, no token) verified'
    )

    const idleRssBytes = readContainerMemoryBytes()
    console.log(
        `[browser-verify] Idle memory (cgroup): ${(idleRssBytes / (1024 * 1024)).toFixed(1)} MiB`
    )

    // 2. Verify proxy port and origin denial inside the container.
    const proxyCheck = execInContainer(`
node -e '
const net = require("node:net");
function send(target) {
    return new Promise((resolve, reject) => {
        const s = net.connect(3128, "127.0.0.1", () => {
            s.write("CONNECT " + target + " HTTP/1.1\\r\\nHost: " + target + "\\r\\n\\r\\n");
        });
        let data = "";
        s.on("data", chunk => {
            data += chunk.toString();
            if (data.includes("\\r\\n\\r\\n")) { s.destroy(); resolve(data.split("\\r\\n")[0]); }
        });
        s.on("end", () => resolve(data.split("\\r\\n")[0]));
        s.on("error", reject);
    });
}
Promise.all([
    send("example.com:8080"),
    send("postdot.example.com:443"),
    send("127.0.0.1:443"),
]).then(res => console.log(JSON.stringify(res)));
'
`)
    const proxyResults = JSON.parse(proxyCheck) as string[]
    for (const line of proxyResults) {
        if (line !== 'HTTP/1.1 403 Forbidden') {
            throw new Error(
                `Expected 403 Forbidden from proxy, got: ${JSON.stringify(proxyResults)}`
            )
        }
    }
    console.log('[browser-verify] In-container proxy port/origin/private denial verified')

    // 3. Launch Chromium via /command, exercise the exclusive takeover lease protocol, and verify sandbox and non-root UID.
    const missingClientTake = await sendCommand(controlIp, 'take')
    if (missingClientTake.status !== 400 || missingClientTake.body.code !== 'INVALID_CLIENT') {
        throw new Error(
            `Expected take without clientId to return 400 INVALID_CLIENT, got: ${missingClientTake.status} ${JSON.stringify(missingClientTake.body)}`
        )
    }

    const takeResult = await sendCommand(controlIp, 'take', { clientId: primaryClientId })
    const leaseToken = takeResult.body.leaseToken
    const takeControl = readControl(takeResult.body)
    if (
        takeResult.status !== 200 ||
        typeof leaseToken !== 'string' ||
        !/^[a-f0-9]{16,128}$/.test(leaseToken) ||
        takeResult.body.taken !== true ||
        takeControl.state !== 'taken' ||
        takeControl.ownedByCaller !== true ||
        typeof takeControl.leaseExpiresAt !== 'number'
    ) {
        throw new Error(`take failed: ${takeResult.status} ${JSON.stringify(takeResult.body)}`)
    }
    assertAuthoritativeOrigin('take', takeResult.body, {
        origin: 'about:blank',
        security: 'other',
    })

    const heartbeatResult = await sendCommand(controlIp, 'heartbeat', {
        clientId: primaryClientId,
        leaseToken,
    })
    const heartbeatControl = readControl(heartbeatResult.body)
    if (
        heartbeatResult.status !== 200 ||
        heartbeatResult.body.taken !== true ||
        heartbeatControl.state !== 'taken' ||
        heartbeatControl.ownedByCaller !== true ||
        typeof heartbeatControl.leaseExpiresAt !== 'number' ||
        heartbeatControl.leaseExpiresAt < takeControl.leaseExpiresAt
    ) {
        throw new Error(
            `heartbeat failed: ${heartbeatResult.status} ${JSON.stringify(heartbeatResult.body)}`
        )
    }
    assertAuthoritativeOrigin('heartbeat', heartbeatResult.body, {
        origin: 'about:blank',
        security: 'other',
    })

    // A second Studio tab must not steal, renew, release, resume, or drive a leased profile.
    for (const [action, extra] of [
        ['take', {}],
        ['heartbeat', {}],
        ['release', {}],
        ['resume', {}],
        ['click', { x: 10, y: 10 }],
    ] as const) {
        const attempt = await sendCommand(controlIp, action, {
            clientId: secondaryClientId,
            ...extra,
        })
        if (attempt.status !== 409 || attempt.body.code !== 'LEASE_HELD_BY_OTHER') {
            throw new Error(
                `Expected second client ${action} to fail with 409 LEASE_HELD_BY_OTHER, got: ${attempt.status} ${JSON.stringify(attempt.body)}`
            )
        }
    }

    // The second tab can still watch read-only frames and sees it does not hold control.
    const secondaryShot = await sendCommand(controlIp, 'screenshot', {
        clientId: secondaryClientId,
    })
    const secondaryControl = readControl(secondaryShot.body)
    if (
        secondaryShot.status !== 200 ||
        typeof secondaryShot.body.image !== 'string' ||
        secondaryShot.body.taken !== false ||
        secondaryControl.state !== 'taken' ||
        secondaryControl.ownedByCaller !== false
    ) {
        throw new Error(
            `Expected second client read-only screenshot to succeed without ownership, got: ${secondaryShot.status} ${JSON.stringify(secondaryShot.body)}`
        )
    }
    assertAuthoritativeOrigin('secondary screenshot', secondaryShot.body, {
        origin: 'about:blank',
        security: 'other',
    })

    // Assistant actions are blocked while a Studio tab holds the lease.
    const blockedAssistant = await sendCommand(
        controlIp,
        'screenshot',
        { conversationId: `verify-conv-${runId}` },
        'assistant'
    )
    if (blockedAssistant.status !== 409 || blockedAssistant.body.code !== 'BROWSER_TAKEN') {
        throw new Error(
            `Expected assistant screenshot while leased to return 409 BROWSER_TAKEN, got: ${blockedAssistant.status} ${JSON.stringify(blockedAssistant.body)}`
        )
    }

    // Stale-origin clicks are rejected; matching-origin clicks succeed.
    const staleClick = await sendCommand(controlIp, 'click', {
        clientId: primaryClientId,
        leaseToken,
        x: 10,
        y: 10,
        expectedOrigin: 'https://stale.example',
    })
    if (staleClick.status !== 409 || staleClick.body.code !== 'STALE_CLICK') {
        throw new Error(
            `Expected stale-origin click to return 409 STALE_CLICK, got: ${staleClick.status} ${JSON.stringify(staleClick.body)}`
        )
    }
    const matchingClick = await sendCommand(controlIp, 'click', {
        clientId: primaryClientId,
        leaseToken,
        x: 10,
        y: 10,
        expectedOrigin: 'about:blank',
    })
    if (matchingClick.status !== 200) {
        throw new Error(
            `Expected matching-origin click to succeed, got: ${matchingClick.status} ${JSON.stringify(matchingClick.body)}`
        )
    }
    assertAuthoritativeOrigin('matching click', matchingClick.body, {
        origin: 'about:blank',
        security: 'other',
    })

    const initialShot = await sendCommand(controlIp, 'screenshot', {
        clientId: primaryClientId,
        leaseToken,
    })
    const initialShotControl = readControl(initialShot.body)
    if (
        initialShot.status !== 200 ||
        typeof initialShot.body.image !== 'string' ||
        initialShot.body.taken !== true ||
        initialShotControl.state !== 'taken' ||
        initialShotControl.ownedByCaller !== true
    ) {
        throw new Error(
            `Initial screenshot failed: ${initialShot.status} ${JSON.stringify(initialShot.body)}`
        )
    }
    assertAuthoritativeOrigin('initial screenshot', initialShot.body, {
        origin: 'about:blank',
        security: 'other',
    })
    console.log(
        '[browser-verify] Exclusive takeover lease, heartbeat, steal refusal, and authoritative origin verified'
    )

    // Verify Chromium is running sandboxed as UID 65000 without --no-sandbox.
    const chromeAudit = execInContainer(`
node -e '
const fs = require("node:fs");
const procs = [];
for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    try {
        const cmdline = fs.readFileSync("/proc/" + entry + "/cmdline", "utf8").replace(/\\0/g, " ").trim();
        if (entry === String(process.pid) || entry === String(process.ppid)) continue;
        if (!cmdline.includes("/chromium/chromium") && !cmdline.startsWith("/usr/bin/chromium")) continue;
        const status = fs.readFileSync("/proc/" + entry + "/status", "utf8");
        const uid = /^Uid:\\s+(\\d+)/m.exec(status)?.[1];
        const noNewPrivs = /^NoNewPrivs:\\s+(\\d+)/m.exec(status)?.[1];
        const seccomp = /^Seccomp:\\s+(\\d+)/m.exec(status)?.[1];
        procs.push({ pid: entry, cmdline, uid, noNewPrivs, seccomp });
    } catch {}
}
console.log(JSON.stringify(procs));
'
`)
    const chromeProcs = JSON.parse(chromeAudit) as {
        pid: string
        cmdline: string
        uid: string
        noNewPrivs: string
        seccomp: string
    }[]
    if (chromeProcs.length === 0) {
        throw new Error('Expected running Chromium processes')
    }
    for (const proc of chromeProcs) {
        if (proc.uid !== '65000') {
            throw new Error(`Chromium process ran as UID ${proc.uid}, expected 65000`)
        }
        if (proc.cmdline.includes('--no-sandbox')) {
            throw new Error(`Chromium process contains --no-sandbox: ${proc.cmdline}`)
        }
        if (proc.noNewPrivs !== '1') {
            throw new Error(`Chromium process missing NoNewPrivs=1: ${JSON.stringify(proc)}`)
        }
    }
    const sandboxedChildren = chromeProcs.filter(proc => proc.seccomp === '2')
    if (sandboxedChildren.length === 0) {
        throw new Error(
            `Expected sandboxed Chromium child processes with Seccomp=2, got: ${JSON.stringify(chromeProcs)}`
        )
    }
    console.log(
        `[browser-verify] Sandboxed Chromium verified (${chromeProcs.length} processes, UID 65000, no --no-sandbox, ${sandboxedChildren.length} with Seccomp=2)`
    )

    const activeRssBytes = readContainerMemoryBytes()
    console.log(
        `[browser-verify] Active memory (1 profile, cgroup): ${(activeRssBytes / (1024 * 1024)).toFixed(1)} MiB`
    )

    // 4. Verify real-Chromium popup handling through /command.
    execInContainer(`
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
(async () => {
${cdpConnectContextSnippet}
    const page = context.pages()[0];
    await page.setContent(\`<!doctype html><h1>Opener Content</h1><button id="open-popup">Open Popup</button><script>
        document.getElementById("open-popup").addEventListener("click", () => {
            const w = window.open("about:blank", "_blank");
            w.document.write("<!doctype html><h1>Popup Content</h1><button id=close-popup onclick=window.close()>Close</button>");
            w.document.close();
        });
    </script>\`);
    await browser.close();
})();
'
`)
    // Explicitly release the lease so the assistant actor can use selector clicks and read.
    const releaseResult = await sendCommand(controlIp, 'release', {
        clientId: primaryClientId,
        leaseToken,
    })
    const releaseControl = readControl(releaseResult.body)
    if (
        releaseResult.status !== 200 ||
        releaseResult.body.taken !== false ||
        releaseControl.state !== 'assistant' ||
        releaseControl.ownedByCaller !== false
    ) {
        throw new Error(
            `Expected explicit release to return control to assistant, got: ${releaseResult.status} ${JSON.stringify(releaseResult.body)}`
        )
    }
    assertAuthoritativeOrigin('release', releaseResult.body, {
        origin: 'about:blank',
        security: 'other',
    })

    const resumeResult = await sendCommand(controlIp, 'resume', {
        clientId: primaryClientId,
    })
    const resumeControl = readControl(resumeResult.body)
    if (
        resumeResult.status !== 200 ||
        resumeResult.body.taken !== false ||
        resumeControl.state !== 'assistant' ||
        resumeControl.pauseReason !== null
    ) {
        throw new Error(
            `Expected resume after release to keep assistant state, got: ${resumeResult.status} ${JSON.stringify(resumeResult.body)}`
        )
    }
    assertAuthoritativeOrigin('resume', resumeResult.body, {
        origin: 'about:blank',
        security: 'other',
    })
    console.log('[browser-verify] Explicit lease release and resume verified')

    const beforePopup = await sendCommand(controlIp, 'read', {}, 'assistant')
    if (
        beforePopup.status !== 200 ||
        !String(beforePopup.body.text ?? '').includes('Opener Content')
    ) {
        throw new Error(`Expected Opener Content, got: ${JSON.stringify(beforePopup)}`)
    }
    assertAuthoritativeOrigin('read before popup', beforePopup.body, {
        origin: 'about:blank',
        security: 'other',
    })
    const clickOpen = await sendCommand(
        controlIp,
        'click',
        { selector: '#open-popup' },
        'assistant'
    )
    if (clickOpen.status !== 200) {
        throw new Error(`Failed clicking #open-popup: ${JSON.stringify(clickOpen)}`)
    }
    const insidePopup = await sendCommand(controlIp, 'read', {}, 'assistant')
    if (
        insidePopup.status !== 200 ||
        !String(insidePopup.body.text ?? '').includes('Popup Content')
    ) {
        throw new Error(`Expected Popup Content in popup tab, got: ${JSON.stringify(insidePopup)}`)
    }
    assertAuthoritativeOrigin('read inside popup', insidePopup.body, {
        origin: 'about:blank',
        security: 'other',
    })
    const clickClose = await sendCommand(
        controlIp,
        'click',
        { selector: '#close-popup' },
        'assistant'
    )
    // The contract is the end state: popup closed, focus back on the opener. A click
    // whose handler closes its own window can land and still be reported as an error
    // by the driver (run 48582604888 attempt 1 returned a generic 422), so only fail
    // here when the opener was not restored; the click result is kept in the message.
    // The non-200 tolerance below only serves the previous-release image: when upgrade
    // acceptance runs this same verification against that image, its older sidecar has
    // no click-closes-page tolerance, while the candidate sidecar tolerates the landed
    // click itself and returns 200.
    const afterPopup = await sendCommand(controlIp, 'read', {}, 'assistant')
    if (
        afterPopup.status !== 200 ||
        !String(afterPopup.body.text ?? '').includes('Opener Content')
    ) {
        throw new Error(
            `Expected focus to return to Opener Content after close click ${JSON.stringify(clickClose)}, got: ${JSON.stringify(afterPopup)}`
        )
    }
    if (clickClose.status !== 200) {
        console.log(
            `[browser-verify] Close click reported ${clickClose.status} but the popup closed and the opener was restored: ${JSON.stringify(clickClose.body)}`
        )
    }
    assertAuthoritativeOrigin('read after popup', afterPopup.body, {
        origin: 'about:blank',
        security: 'other',
    })
    console.log('[browser-verify] Real-Chromium popup open and close focus restoration verified')

    // 4b. Local page popups (window.open and target=_blank): each popup is
    // reported as an opened tab, becomes the current page, and a
    // self-close returns focus to the opener. Popups serve blob pages
    // from the local opener itself, so this stays offline: the egress
    // proxy rightly refuses loopback and private targets. The check
    // page then reports the browser presentation.
    execInContainer(`
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
(async () => {
${cdpConnectContextSnippet}
    const page = context.pages()[0];
    await page.setContent(\`<!doctype html><h1>Local Opener</h1><button id=open-window>Open window</button><a id=open-blank target=_blank>Open blank target</a><script>
        function popupUrl(title, heading) {
            const html = "<!doctype html><title>" + title + "</title><h1>" + heading + "</h1><button id=self-close onclick=window.close()>Close</button>";
            return URL.createObjectURL(new Blob([html], { type: "text/html" }));
        }
        document.getElementById("open-window").addEventListener("click", () => {
            window.open(popupUrl("Window Popup", "Window Popup"), "_blank");
        });
        document.getElementById("open-blank").href = popupUrl("Blank Target Popup", "Blank Target Popup");
    </script>\`);
    await browser.close();
})();
'
`)
    async function expectLocalText(label: string, expected: string) {
        const read = await sendCommand(controlIp, 'read', {}, 'assistant')
        if (read.status !== 200 || !String(read.body.text ?? '').includes(expected)) {
            throw new Error(`Expected ${label} to show ${expected}, got: ${JSON.stringify(read)}`)
        }
        return read
    }
    function openedTabsOf(body: Record<string, unknown>): { url: string; title: string }[] {
        const opened = Array.isArray(body.openedTabs) ? body.openedTabs : []
        return opened
            .filter(
                (entry): entry is Record<string, unknown> =>
                    entry !== null && typeof entry === 'object'
            )
            .map(entry => ({
                url: String(entry.url ?? ''),
                title: String(entry.title ?? ''),
            }))
            .filter(entry => entry.url.length > 0)
    }
    await expectLocalText('local opener', 'Local Opener')

    const clickWindow = await sendCommand(
        controlIp,
        'click',
        { selector: '#open-window' },
        'assistant'
    )
    const windowPopup = openedTabsOf(clickWindow.body).find(entry =>
        entry.title.includes('Window Popup')
    )
    if (clickWindow.status !== 200 || windowPopup === undefined) {
        throw new Error(
            `Expected window.open popup reported as an opened tab, got: ${JSON.stringify(clickWindow)}`
        )
    }
    await expectLocalText('window popup', 'Window Popup')
    const closeWindow = await sendCommand(
        controlIp,
        'click',
        { selector: '#self-close' },
        'assistant'
    )
    if (closeWindow.status !== 200) {
        throw new Error(`Failed closing window popup: ${JSON.stringify(closeWindow)}`)
    }
    await expectLocalText('opener after window popup close', 'Local Opener')

    const clickBlank = await sendCommand(
        controlIp,
        'click',
        { selector: '#open-blank' },
        'assistant'
    )
    const blankPopup = openedTabsOf(clickBlank.body).find(entry =>
        entry.title.includes('Blank Target Popup')
    )
    if (clickBlank.status !== 200 || blankPopup === undefined) {
        throw new Error(
            `Expected target=_blank popup reported as an opened tab, got: ${JSON.stringify(clickBlank)}`
        )
    }
    await expectLocalText('blank target popup', 'Blank Target Popup')
    const closeBlank = await sendCommand(
        controlIp,
        'click',
        { selector: '#self-close' },
        'assistant'
    )
    if (closeBlank.status !== 200) {
        throw new Error(`Failed closing blank target popup: ${JSON.stringify(closeBlank)}`)
    }
    await expectLocalText('opener after blank target close', 'Local Opener')

    // Tab activation switches between two live popup pages without
    // navigating: each keeps its own page when it becomes current again.
    // The popups open sequentially (the second from the opener page over
    // CDP, since commands act on the current page) so timing never hides
    // a report: the blank popup record may land in its own click drain
    // or in the next command drain, and both are collected here.
    const clickWindowAgain = await sendCommand(
        controlIp,
        'click',
        { selector: '#open-window' },
        'assistant'
    )
    const bothWindow = openedTabsOf(clickWindowAgain.body).find(entry =>
        entry.title.includes('Window Popup')
    )
    if (clickWindowAgain.status !== 200 || bothWindow === undefined) {
        throw new Error(
            `Expected window popup reported as an opened tab, got: ${JSON.stringify(clickWindowAgain)}`
        )
    }
    execInContainer(`
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
(async () => {
${cdpConnectContextSnippet}
    const pages = context.pages();
    const opener = pages.find(candidate => candidate.url() === "about:blank") ?? pages[0];
    await opener.locator("#open-blank").click();
    await browser.close();
})();
'
`)
    let bothBlank = openedTabsOf(clickWindowAgain.body).find(entry =>
        entry.title.includes('Blank Target Popup')
    )
    let lastBlankRead: Awaited<ReturnType<typeof sendCommand>> | null = null
    for (let attempt = 0; attempt < 25 && bothBlank === undefined; attempt++) {
        await Bun.sleep(200)
        lastBlankRead = await sendCommand(controlIp, 'read', {}, 'assistant')
        bothBlank = openedTabsOf(lastBlankRead.body).find(entry =>
            entry.title.includes('Blank Target Popup')
        )
    }
    if (bothBlank === undefined) {
        throw new Error(
            `Expected target=_blank popup reported as an opened tab, got: ${JSON.stringify(clickWindowAgain)} last read: ${JSON.stringify(lastBlankRead)}`
        )
    }
    await expectLocalText('last opened popup', 'Blank Target Popup')
    const activateWindow = await sendCommand(
        controlIp,
        'activatePage',
        { url: bothWindow.url },
        'assistant'
    )
    if (activateWindow.status !== 200 || activateWindow.body.switched !== true) {
        throw new Error(
            `Expected activatePage to switch to the live window popup, got: ${JSON.stringify(activateWindow)}`
        )
    }
    await expectLocalText('window popup after activation switch', 'Window Popup')
    const activateBlank = await sendCommand(
        controlIp,
        'activatePage',
        { url: bothBlank.url },
        'assistant'
    )
    if (activateBlank.status !== 200 || activateBlank.body.switched !== true) {
        throw new Error(
            `Expected activatePage to switch to the live blank popup, got: ${JSON.stringify(activateBlank)}`
        )
    }
    await expectLocalText('blank popup after activation switch', 'Blank Target Popup')
    const closeSwitched = await sendCommand(
        controlIp,
        'click',
        { selector: '#self-close' },
        'assistant'
    )
    if (closeSwitched.status !== 200) {
        throw new Error(`Failed closing switched popup: ${JSON.stringify(closeSwitched)}`)
    }
    await expectLocalText('opener after switched popup close', 'Local Opener')
    console.log(
        '[browser-verify] Local window.open and target=_blank popups, opener return and activation switching verified'
    )

    // Fingerprint check page: a normal desktop presentation, no bot flags.
    execInContainer(`
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
(async () => {
${cdpConnectContextSnippet}
    const pages = context.pages();
    const page = pages.find(candidate => candidate.url() === "about:blank") ?? pages[0];
    await page.setContent(\`<!doctype html><pre id=out></pre><script>var gl = document.createElement("canvas").getContext("webgl2") || document.createElement("canvas").getContext("webgl"); var renderer = "none"; if (gl) { var ext = gl.getExtension("WEBGL_debug_renderer_info"); renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)); } document.getElementById("out").textContent = "webdriver=" + navigator.webdriver + " ua=" + navigator.userAgent + " languages=" + navigator.languages.join(",") + " language=" + navigator.language + " webgl=" + (gl ? "ok" : "failed") + " renderer=" + renderer</script>\`);
    await browser.close();
})();
'
`)
    const checkRead = await expectLocalText('fingerprint check page', 'webdriver=')
    const checkText = String(checkRead.body.text ?? '')
    if (!checkText.includes('webdriver=false')) {
        throw new Error(`Expected navigator.webdriver=false, got: ${checkText}`)
    }
    if (checkText.includes('HeadlessChrome') || checkText.includes('Headless')) {
        throw new Error(`Expected no Headless marker in the UA, got: ${checkText}`)
    }
    if (!checkText.includes('ua=Mozilla/5.0') || !checkText.includes('Chrome/')) {
        throw new Error(`Expected a Chrome user agent, got: ${checkText}`)
    }
    const languagesMatch = /languages=([^ ]*)/.exec(checkText)
    if (!languagesMatch || !languagesMatch[1]?.includes('en')) {
        throw new Error(`Expected languages to be set, got: ${checkText}`)
    }
    // WebGL is informational only: without a GPU the context
    // reports failed (renderer=none) with or without WebGL flags, so the
    // dropped flags change no observable value here (review). The check
    // page still prints the outcome for the log.
    if (!checkText.includes('webgl=ok') && !checkText.includes('webgl=failed')) {
        throw new Error(`Expected the check page to report a WebGL outcome, got: ${checkText}`)
    }
    console.log(`[browser-verify] Browser presentation check passed: ${checkText.slice(0, 180)}`)

    // Close the still-open window popup from the activation sequence so
    // later sections see only the opener page, as they did before.
    execInContainer(`
node -e '
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
(async () => {
${cdpConnectContextSnippet}
    for (const candidate of context.pages()) {
        if (candidate.url().startsWith("blob:")) await candidate.close();
    }
    await browser.close();
})();
'
`)

    // Confirm-mode probe against a real form page, shadow root and iframe:
    // submitting targets park, ordinary form filling never does.
    const probePage = execInContainer(`
node -e '
const { chromium } = require("playwright-core");
(async () => {
    const fs = require("fs");
    const path = require("path");
${cdpConnectContextSnippet}
    const page = context.pages().find(p => !p.isClosed());
    await page.setContent(\`
        <form id="f">
            <input id="title" type="text" placeholder="Title">
            <textarea id="body" placeholder="Comment"></textarea>
            <label><input id="agree" type="checkbox"> Agree</label>
            <select id="cat"><option>News</option></select>
            <a id="help" href="https://example.com/help">Help</a>
            <button id="go" type="submit"><span id="go-label">Publish now</span></button>
        </form>
        <div id="host"></div>
        <iframe id="fr"></iframe>
        <script>
            const shadow = document.querySelector("#host").attachShadow({ mode: "open" });
            shadow.innerHTML = "<form><button id=\\"shadow-go\\" type=\\"submit\\">Shadow publish</button></form>";
        <\\/script>\`);
    await page.frameLocator("#fr").locator("body").evaluate(body => {
        body.innerHTML = "<form><input id=\\"inner-title\\" type=\\"text\\"><button id=\\"inner-go\\" type=\\"submit\\">Inner publish</button></form>";
    });
    await page.frameLocator("#fr").locator("#inner-title").waitFor();
    const center = async locator => {
        const box = await locator.boundingBox();
        return box ? [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)] : null;
    };
    const shadowCenter = await page.evaluate(() => {
        const host = document.querySelector("#host");
        if (!host.shadowRoot) host.attachShadow({ mode: "open" });
        if (!host.shadowRoot.querySelector("#shadow-go")) {
            host.shadowRoot.innerHTML = "<form><button id=\\"shadow-go\\" type=\\"submit\\">Shadow publish</button></form>";
        }
        const box = host.shadowRoot.querySelector("#shadow-go").getBoundingClientRect();
        return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
    });
    console.log(JSON.stringify({
        go: await center(page.locator("#go")),
        title: await center(page.locator("#title")),
        innerGo: await center(page.frameLocator("#fr").locator("#inner-go")),
        shadowGo: shadowCenter,
    }));
    await browser.close().catch(() => {});
})().catch(error => { console.error(error); process.exit(1); });
'
`)
    const probeCenters = JSON.parse(probePage.trim().split('\n').at(-1) ?? '{}') as {
        go: [number, number] | null
        title: [number, number] | null
        innerGo: [number, number] | null
        shadowGo: [number, number] | null
    }
    if (
        !probeCenters.go ||
        !probeCenters.title ||
        !probeCenters.innerGo ||
        !probeCenters.shadowGo
    ) {
        throw new Error(`Probe page centers missing: ${probePage}`)
    }
    const focusViaCdp = async (selector: string) => {
        execInContainer(`
node -e '
const { chromium } = require("playwright-core");
(async () => {
    const fs = require("fs");
    const path = require("path");
${cdpConnectContextSnippet}
    const page = context.pages().find(p => !p.isClosed());
    await page.locator(${JSON.stringify(selector)}).focus();
    await browser.close().catch(() => {});
})().catch(error => { console.error(error); process.exit(1); });
'
`)
    }
    const probeSubmit = async (input: Record<string, unknown>, what: string) => {
        const result = await sendCommand(controlIp, 'probeSubmit', input, 'assistant')
        if (result.status !== 200) {
            throw new Error(`probeSubmit ${what} failed: ${JSON.stringify(result)}`)
        }
        return result.body
    }
    const expectProbe = async (
        input: Record<string, unknown>,
        what: string,
        expected: Record<string, unknown>
    ) => {
        const body = await probeSubmit(input, what)
        for (const [field, value] of Object.entries(expected)) {
            if (body[field] !== value) {
                throw new Error(
                    `probeSubmit ${what}: expected ${field}=${JSON.stringify(value)}, got ${JSON.stringify(body)}`
                )
            }
        }
    }
    await expectProbe({ selector: '#go span' }, 'span in submit button', {
        wouldSubmit: true,
        targetKind: 'submit-button',
        targetLabel: 'Publish now',
    })
    await expectProbe(
        { x: probeCenters.shadowGo[0], y: probeCenters.shadowGo[1] },
        'coordinate click on shadow submit button',
        { wouldSubmit: true, targetKind: 'submit-button', targetLabel: 'Shadow publish' }
    )
    await expectProbe({ selector: '#title' }, 'text input click', { wouldSubmit: false })
    await expectProbe({ selector: '#agree' }, 'checkbox click', { wouldSubmit: false })
    await expectProbe({ selector: '#cat' }, 'select click', { wouldSubmit: false })
    await expectProbe({ selector: '#help' }, 'plain link click', { wouldSubmit: false })
    await expectProbe({ selector: '#body' }, 'textarea click', { wouldSubmit: false })
    await expectProbe(
        { x: probeCenters.go[0], y: probeCenters.go[1] },
        'coordinate click on submit button',
        { wouldSubmit: true, targetKind: 'submit-button' }
    )
    await expectProbe(
        { x: probeCenters.title[0], y: probeCenters.title[1] },
        'coordinate click on text input',
        { wouldSubmit: false }
    )
    await expectProbe(
        { x: probeCenters.innerGo[0], y: probeCenters.innerGo[1] },
        'coordinate click inside iframe submit button',
        { wouldSubmit: true, targetKind: 'submit-button', targetLabel: 'Inner publish' }
    )
    const focusTitle = await sendCommand(controlIp, 'click', { selector: '#title' }, 'assistant')
    if (focusTitle.status !== 200) {
        throw new Error(`Failed clicking #title to focus: ${JSON.stringify(focusTitle)}`)
    }
    await expectProbe({ key: 'Enter' }, 'Enter in focused text field', {
        wouldSubmit: true,
        targetKind: 'enter-in-form',
    })
    await expectProbe({ key: 'NumpadEnter' }, 'NumpadEnter in focused text field', {
        wouldSubmit: true,
        targetKind: 'enter-in-form',
    })
    const focusBody = await sendCommand(controlIp, 'click', { selector: '#body' }, 'assistant')
    if (focusBody.status !== 200) {
        throw new Error(`Failed clicking #body to focus: ${JSON.stringify(focusBody)}`)
    }
    await expectProbe({ key: 'Enter' }, 'plain Enter in textarea', { wouldSubmit: false })
    await expectProbe({ key: 'Control+Enter' }, 'Ctrl+Enter in textarea', {
        wouldSubmit: true,
        targetKind: 'post-shortcut',
    })
    await expectProbe({ key: 'NumpadEnter' }, 'NumpadEnter in textarea', { wouldSubmit: false })
    await focusViaCdp('#go')
    await expectProbe({ key: ' ' }, 'Space on focused submit button', {
        wouldSubmit: true,
        targetKind: 'submit-button',
    })
    await expectProbe({ key: 'Enter' }, 'Enter on focused submit button', {
        wouldSubmit: true,
        targetKind: 'submit-button',
    })
    console.log('[browser-verify] Confirm-mode probe classification verified')

    // 4b. Verify release triggers an atomic streaming checkpoint save and expired commands return 408.
    const takeForCheckpoint = await sendCommand(
        controlIp,
        'take',
        { clientId: primaryClientId },
        'studio'
    )
    const checkpointLeaseToken = takeForCheckpoint.body.leaseToken
    if (
        takeForCheckpoint.status !== 200 ||
        typeof checkpointLeaseToken !== 'string' ||
        checkpointLeaseToken === leaseToken
    ) {
        throw new Error(
            `Expected take for checkpoint to return a fresh lease token, got: ${JSON.stringify(takeForCheckpoint)}`
        )
    }
    const releaseCheckpoint = await sendCommand(
        controlIp,
        'release',
        { clientId: primaryClientId, leaseToken: checkpointLeaseToken },
        'studio'
    )
    if (
        releaseCheckpoint.status !== 200 ||
        readControl(releaseCheckpoint.body).state !== 'assistant'
    ) {
        throw new Error(
            `Expected release checkpoint to succeed, got: ${JSON.stringify(releaseCheckpoint)}`
        )
    }
    const checkpointArchive = execInContainer(
        `node -e 'const fs = require("node:fs"); const s = fs.statSync("/profiles/${profileId}.state.aes"); console.log(s.size);'`
    )
    if (!(Number(checkpointArchive) > 28)) {
        throw new Error(
            `Expected non-empty shared checkpoint state file, got size: ${checkpointArchive}`
        )
    }
    const expiredCommand = await sendCommand(
        controlIp,
        'screenshot',
        { clientId: primaryClientId, timeoutMs: 0 },
        'studio'
    )
    if (expiredCommand.status !== 408) {
        throw new Error(
            `Expected expired command to return 408, got: ${JSON.stringify(expiredCommand)}`
        )
    }
    console.log(
        `[browser-verify] Release checkpoint (${checkpointArchive} bytes) and expired command drop verified`
    )

    // 5. Verify crash recovery: kill all Chromium processes as UID 65000 with SIGKILL and ensure next command recovers cleanly.
    const initialPids = new Set(chromeProcs.map(p => p.pid))
    runDocker([
        'exec',
        '-u',
        '65000:65000',
        containerName,
        'node',
        '-e',
        `
const fs = require("node:fs");
for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    if (entry === String(process.pid) || entry === String(process.ppid)) continue;
    try {
        const cmdline = fs.readFileSync("/proc/" + entry + "/cmdline", "utf8");
        if (cmdline.includes("/chromium/chromium") || cmdline.startsWith("/usr/bin/chromium")) process.kill(Number(entry), "SIGKILL");
    } catch {}
}
`,
    ])

    // Wait briefly for the SIGKILL exit event to propagate, then request a screenshot.
    await Bun.sleep(300)
    let recovered = await sendCommand(controlIp, 'screenshot', { clientId: primaryClientId })
    if (recovered.status === 503) {
        recovered = await sendCommand(controlIp, 'screenshot', { clientId: primaryClientId })
    }
    if (recovered.status !== 200 || typeof recovered.body.image !== 'string') {
        throw new Error(
            `Expected crash recovery screenshot to succeed, got: ${recovered.status} ${JSON.stringify(recovered.body)}`
        )
    }
    assertAuthoritativeOrigin('crash recovery screenshot', recovered.body, {
        origin: 'about:blank',
        security: 'other',
    })

    const afterCrashAudit = execInContainer(`
node -e '
const fs = require("node:fs");
const pids = [];
for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    try {
        const cmdline = fs.readFileSync("/proc/" + entry + "/cmdline", "utf8");
        if (entry === String(process.pid) || entry === String(process.ppid)) continue;
        if (cmdline.includes("/chromium/chromium") || cmdline.startsWith("/usr/bin/chromium")) pids.push(entry);
    } catch {}
}
console.log(JSON.stringify(pids));
'
`)
    const newPids = JSON.parse(afterCrashAudit) as string[]
    if (newPids.length === 0 || newPids.some(pid => initialPids.has(pid))) {
        throw new Error(
            `Expected fresh Chromium PIDs after crash recovery, got: ${JSON.stringify(newPids)}`
        )
    }
    console.log(
        `[browser-verify] Crash recovery verified (${newPids.length} fresh Chromium processes)`
    )

    // 6. Verify POSTDOT_BROWSER_MODE=isolated fallback (start, sandbox, open, save .aes, stop, reopen).
    runDocker(['volume', 'create', isolatedVolumeName])
    isolatedVolumeCreated = true

    const startIsolatedContainer = () => {
        const isoArgs = [
            'create',
            '--name',
            isolatedContainerName,
            '--init',
            '--memory=2g',
            '--cpus=2',
            '--pids-limit=512',
            '--shm-size=256m',
            '--cap-drop=ALL',
            '--cap-add=NET_ADMIN',
            '--cap-add=SETUID',
            '--cap-add=SETGID',
            '--cap-add=SETPCAP',
            '--cap-add=CHOWN',
            '--cap-add=DAC_OVERRIDE',
            '--cap-add=FOWNER',
            '--security-opt',
            `seccomp=${seccompPath}`,
            ...(appArmorOpt ? ['--security-opt', appArmorOpt] : []),
            '--tmpfs',
            '/run/chromium:size=512m,mode=0700,uid=65000,gid=65000',
            '--tmpfs',
            '/tmp:size=64m',
            '-v',
            `${isolatedVolumeName}:/profiles`,
            '-e',
            'POSTDOT_BROWSER_MODE=isolated',
            '-e',
            `POSTDOT_BROWSER_TOKEN=${token}`,
            '-e',
            'POSTDOT_BROWSER_CONTROL_INTERFACE=control0',
            '-e',
            'POSTDOT_BROWSER_BLOCKED_ORIGINS=https://postdot.example.com',
            '--network',
            egressNetwork,
            imageTag,
        ]
        runDocker(isoArgs)
        isolatedCreated = true
        runDocker([
            'network',
            'connect',
            '--driver-opt',
            'com.docker.network.endpoint.ifname=control0',
            controlNetwork,
            isolatedContainerName,
        ])
        runDocker(['start', isolatedContainerName])
        const isoCtrlIp = runDocker([
            'inspect',
            '-f',
            `{{(index .NetworkSettings.Networks "${controlNetwork}").IPAddress}}`,
            isolatedContainerName,
        ])
        if (!isIP(isoCtrlIp)) {
            throw new Error(`Invalid isolated control IP: ${isoCtrlIp}`)
        }
        return isoCtrlIp
    }

    const waitControlReady = async (ip: string) => {
        const deadline = Date.now() + 20_000
        while (Date.now() < deadline) {
            try {
                const res = await fetch(`http://${ip}:8080/health`, {
                    headers: { authorization: `Bearer ${token}` },
                })
                if (res.ok || res.status === 404) return
            } catch {}
            await Bun.sleep(150)
        }
        throw new Error(`Isolated browser server at ${ip}:8080 did not become ready`)
    }

    const isoCtrlIp = startIsolatedContainer()
    await waitControlReady(isoCtrlIp)

    const isoTake = await sendCommand(isoCtrlIp, 'take', { clientId: primaryClientId }, 'studio')
    if (isoTake.status !== 200 || typeof isoTake.body.leaseToken !== 'string') {
        throw new Error(`Isolated mode take failed: ${JSON.stringify(isoTake)}`)
    }
    const isoShot = await sendCommand(isoCtrlIp, 'screenshot', { clientId: primaryClientId })
    if (isoShot.status !== 200 || typeof isoShot.body.image !== 'string') {
        throw new Error(`Isolated mode screenshot failed: ${JSON.stringify(isoShot)}`)
    }

    const isoAudit = runDocker([
        'exec',
        isolatedContainerName,
        'node',
        '-e',
        `
const fs = require("node:fs");
const dir = fs.readdirSync("/run/chromium").find(name => name.startsWith("profile-"));
const procs = [];
for (const entry of fs.readdirSync("/proc")) {
    if (!/^\\d+$/.test(entry)) continue;
    try {
        const cmdline = fs.readFileSync("/proc/" + entry + "/cmdline", "utf8").replace(/\\0/g, " ").trim();
        if (entry === String(process.pid) || entry === String(process.ppid)) continue;
        if (!cmdline.includes("/chromium/chromium") && !cmdline.startsWith("/usr/bin/chromium")) continue;
        const status = fs.readFileSync("/proc/" + entry + "/status", "utf8");
        procs.push({
            uid: /^Uid:\\s+(\\d+)/m.exec(status)?.[1],
            noNewPrivs: /^NoNewPrivs:\\s+(\\d+)/m.exec(status)?.[1],
            seccomp: /^Seccomp:\\s+(\\d+)/m.exec(status)?.[1],
            noSandbox: cmdline.includes("--no-sandbox"),
        });
    } catch {}
}
console.log(JSON.stringify({ hasProfileDir: Boolean(dir), procs }));
`,
    ])
    const isoParsed = JSON.parse(isoAudit) as {
        hasProfileDir: boolean
        procs: { uid?: string; noNewPrivs?: string; seccomp?: string; noSandbox: boolean }[]
    }
    if (
        !isoParsed.hasProfileDir ||
        isoParsed.procs.length === 0 ||
        isoParsed.procs.some(p => p.uid !== '65000' || p.noNewPrivs !== '1' || p.noSandbox) ||
        isoParsed.procs.filter(p => p.seccomp === '2').length === 0
    ) {
        throw new Error(`Isolated mode sandbox audit failed: ${isoAudit}`)
    }

    const isoRelease = await sendCommand(
        isoCtrlIp,
        'release',
        { clientId: primaryClientId, leaseToken: isoTake.body.leaseToken },
        'studio'
    )
    if (isoRelease.status !== 200) {
        throw new Error(`Isolated mode release failed: ${JSON.stringify(isoRelease)}`)
    }
    const isoArchiveSize = Number(
        runDocker([
            'exec',
            isolatedContainerName,
            'node',
            '-e',
            `const fs = require("node:fs"); console.log(fs.statSync("/profiles/${profileId}.aes").size);`,
        ])
    )
    if (!(isoArchiveSize > 28)) {
        throw new Error(`Expected isolated .aes archive > 28 bytes, got: ${isoArchiveSize}`)
    }

    // Stop and recreate the isolated container against the same /profiles volume, then reopen.
    runDocker(['stop', '-t', '10', isolatedContainerName])
    runDocker(['rm', '-f', isolatedContainerName])
    isolatedCreated = false

    const isoCtrlIp2 = startIsolatedContainer()
    await waitControlReady(isoCtrlIp2)
    const isoReopen = await sendCommand(isoCtrlIp2, 'screenshot', { clientId: primaryClientId })
    if (isoReopen.status !== 200 || typeof isoReopen.body.image !== 'string') {
        throw new Error(`Isolated mode reopen after stop failed: ${JSON.stringify(isoReopen)}`)
    }
    runDocker(['rm', '-f', isolatedContainerName])
    isolatedCreated = false
    runDocker(['volume', 'rm', isolatedVolumeName])
    isolatedVolumeCreated = false
    console.log(
        `[browser-verify] Isolated fallback verified (sandboxed UID 65000, Seccomp=2, archive ${isoArchiveSize} bytes, stop & reopen)`
    )

    console.log(
        `[browser-verify] PASS | image=${(imageSizeBytes / (1024 * 1024)).toFixed(1)} MiB | idle_rss=${(idleRssBytes / (1024 * 1024)).toFixed(1)} MiB | active_rss=${(activeRssBytes / (1024 * 1024)).toFixed(1)} MiB`
    )
} catch (error) {
    if (containerCreated && !diagnosticsPrinted) {
        diagnosticsPrinted = true
        printContainerDiagnostics(containerName)
    }
    throw error
} finally {
    if (isolatedCreated) {
        runDocker(['rm', '-f', isolatedContainerName], true)
    }
    if (isolatedVolumeCreated) {
        runDocker(['volume', 'rm', isolatedVolumeName], true)
    }
    if (failLoudCreated) {
        runDocker(['rm', '-f', failLoudContainerName], true)
    }
    if (containerCreated) {
        runDocker(['rm', '-f', containerName], true)
    }
    if (controlNetCreated) {
        runDocker(['network', 'rm', controlNetwork], true)
    }
    if (egressNetCreated) {
        runDocker(['network', 'rm', egressNetwork], true)
    }
    if (imageBuilt) {
        runDocker(['rmi', '-f', imageTag], true)
    }
}
