import { mkdtemp, rm } from 'node:fs/promises'
import { cpus, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const API_ARTIFACT_BUDGET_BYTES = 15 * 1024 * 1024
const WEB_INITIAL_JS_BUDGET_BYTES = 180 * 1024
// Static-closure gzip budgets for routes that must stay decoupled from the
// provider registry (~100 KiB gzip) and heavy conversation/composer bundles:
// - queue: includes +210 B of measured Motion runtime cost (430,234 B vs 430,024 B on base).
// - overview: project overview route.
// - botAbout: measured 1,000.4 KiB -> 419.4 KiB (429,411 B) after decoupling DotMissing/useDotProjects;
//   440 KiB leaves ~4.7% headroom while catching any re-import of the conversation bundle.
// - projectBots: measured 684.7 KiB -> 448.1 KiB (458,874 B) after decoupling AssistantOpenButton;
//   470 KiB leaves ~4.7% headroom while catching any re-import of the provider registry.
const WEB_QUEUE_JS_BUDGET_BYTES = 420 * 1024 + 210
const WEB_OVERVIEW_JS_BUDGET_BYTES = 400 * 1024
const WEB_BOT_ABOUT_JS_BUDGET_BYTES = 440 * 1024
const WEB_PROJECT_BOTS_JS_BUDGET_BYTES = 470 * 1024
const PROVIDER_REGISTRY_MINIMUM_BYTES = 100 * 1024
const IDLE_RSS_TARGET_KIB = 150 * 1024
const IDLE_RSS_HARD_CEILING_KIB = 250 * 1024
const RUNTIME_SAMPLES = 5
const WARMUP_MILLISECONDS = 1_000
const HEALTH_TIMEOUT_MILLISECONDS = 5_000

interface ViteManifestChunk {
    file: string
    imports?: string[]
    isEntry?: boolean
}

type ViteManifest = Record<string, ViteManifestChunk>

interface RuntimeSample {
    startupMilliseconds: number
    idleRssKib: number
}

interface PublicationJobSample {
    beforeJobPeakRssKib: number
    peakRssKib: number
    peakIncreaseKib: number
}

function median(values: number[]) {
    const sorted = values.toSorted((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)

    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!
}

function round(value: number) {
    return Math.round(value * 100) / 100
}

async function findAvailablePort() {
    const reservation = Bun.serve({
        port: 0,
        fetch: () => new Response(null, { status: 503 }),
    })
    const port = reservation.port
    await reservation.stop(true)

    return port
}

async function readIdleRssKib(processId: number) {
    const status = await Bun.file(`/proc/${processId}/status`).text()
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status)

    if (!match) {
        throw new Error(`Could not read VmRSS for process ${processId}`)
    }

    return Number(match[1])
}

async function measureRuntimeSample(databaseFilename: string): Promise<RuntimeSample> {
    const port = await findAvailablePort()
    const baseURL = `http://127.0.0.1:${port}`
    const startedAt = performance.now()
    const child = Bun.spawn(['bun', 'apps/api/dist/index.js'], {
        cwd: import.meta.dir.replace(/\/scripts$/, ''),
        env: {
            ...Bun.env,
            BETTER_AUTH_SECRET: 'postdot-footprint-secret-with-at-least-32-characters',
            BETTER_AUTH_URL: baseURL,
            POSTDOT_MEDIA_PUBLIC_URL_SECRET:
                'postdot-footprint-media-public-url-secret-with-at-least-32-characters',
            POSTDOT_PUBLISHER_ENCRYPTION_KEY: '00'.repeat(32),
            POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'footprint-v1',
            DB_FILE_NAME: databaseFilename,
            POSTDOT_DATABASE_URL: undefined,
            POSTDOT_MEDIA_DIRECTORY: join(dirname(databaseFilename), 'media'),
            PORT: String(port),
        },
        stderr: 'pipe',
        stdout: 'ignore',
    })
    const startupErrors = new Response(child.stderr).text()

    try {
        while (performance.now() - startedAt < HEALTH_TIMEOUT_MILLISECONDS) {
            if (child.exitCode !== null) {
                break
            }

            try {
                const response = await fetch(`${baseURL}/health`)

                if (response.ok) {
                    const startupMilliseconds = performance.now() - startedAt
                    await Bun.sleep(WARMUP_MILLISECONDS)

                    return {
                        startupMilliseconds: round(startupMilliseconds),
                        idleRssKib: await readIdleRssKib(child.pid),
                    }
                }
            } catch {
                // The server is still starting.
            }

            await Bun.sleep(5)
        }

        child.kill()
        const errors = (await startupErrors).trim()
        throw new Error(`API did not become healthy within ${HEALTH_TIMEOUT_MILLISECONDS} ms.
${errors}`)
    } finally {
        child.kill()
        await child.exited
    }
}

async function measurePublicationJobSample(
    fixturePath: string,
    databaseFilename: string
): Promise<PublicationJobSample> {
    const child = Bun.spawn(['bun', fixturePath], {
        cwd: import.meta.dir.replace(/\/scripts$/, ''),
        env: {
            ...Bun.env,
            PUBLICATION_JOB_DB: databaseFilename,
            PUBLICATION_JOB_MIGRATIONS: join(
                import.meta.dir.replace(/\/scripts$/, ''),
                'packages/db/migrations'
            ),
        },
        stderr: 'pipe',
        stdout: 'pipe',
    })
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
    ])

    if (exitCode !== 0) {
        throw new Error(`Publication fixture failed with code ${exitCode}: ${stderr.trim()}`)
    }

    return JSON.parse(stdout) as PublicationJobSample
}

function summarizeIdleMemory(runtimeSamples: RuntimeSample[]) {
    const samplesKib = runtimeSamples.map(sample => sample.idleRssKib)
    const medianKib = median(samplesKib)
    const maximumKib = Math.max(...samplesKib)
    return {
        samplesKib,
        medianKib,
        maximumKib,
        targetKib: IDLE_RSS_TARGET_KIB,
        hardCeilingKib: IDLE_RSS_HARD_CEILING_KIB,
        withinTarget: medianKib <= IDLE_RSS_TARGET_KIB,
        withinHardCeiling: maximumKib <= IDLE_RSS_HARD_CEILING_KIB,
    }
}

function collectManifestFiles(manifest: ViteManifest, entryKeys: string[]) {
    const files = new Set<string>()
    const visited = new Set<string>()

    function visit(key: string) {
        if (visited.has(key)) return
        visited.add(key)

        const chunk = manifest[key]
        if (!chunk) throw new Error(`Missing Vite manifest entry: ${key}`)

        if (chunk.file.endsWith('.js')) files.add(chunk.file)
        for (const importedKey of chunk.imports ?? []) visit(importedKey)
    }

    for (const key of entryKeys) visit(key)

    return [...files].toSorted()
}

async function measureWebRoute(
    manifest: ViteManifest,
    applicationEntry: string,
    routeEntry: string
) {
    const files = collectManifestFiles(manifest, [applicationEntry, routeEntry])
    let rawBytes = 0
    let gzipBytes = 0
    const fileSizes = new Map<string, number>()

    for (const file of files) {
        const bytes = await Bun.file(join('apps/web/dist', file)).bytes()
        fileSizes.set(file, bytes.byteLength)
        rawBytes += bytes.byteLength
        gzipBytes += Bun.gzipSync(bytes).byteLength
    }

    return { files, rawBytes, gzipBytes, fileSizes }
}

async function measureWebInitialJavaScript() {
    const manifestPath = 'apps/web/dist/.vite/manifest.json'
    const manifest = (await Bun.file(manifestPath).json()) as ViteManifest
    const applicationEntry = Object.entries(manifest).find(([, chunk]) => chunk.isEntry)?.[0]
    const routeEntries = {
        login: Object.keys(manifest).find(key => key.startsWith('src/routes/login.tsx?')),
        queue: Object.keys(manifest).find(key =>
            key.startsWith('src/routes/dashboard/projects/$projectId/queue.tsx?')
        ),
        overview: Object.keys(manifest).find(key =>
            key.startsWith('src/routes/dashboard/projects/$projectId/overview.tsx?')
        ),
        botAbout: Object.keys(manifest).find(key =>
            key.startsWith('src/routes/dashboard/bots/$dotId.about.tsx?')
        ),
        projectBots: Object.keys(manifest).find(key =>
            key.startsWith('src/routes/dashboard/projects/$projectId/bots.tsx?')
        ),
    }

    const missingEntries = [
        ...(!applicationEntry ? ['applicationEntry'] : []),
        ...Object.entries(routeEntries)
            .filter(([, value]) => !value)
            .map(([name]) => name),
    ]
    if (missingEntries.length > 0) {
        throw new Error(`Could not resolve manifest entries: ${missingEntries.join(', ')}`)
    }

    const login = await measureWebRoute(manifest, applicationEntry!, routeEntries.login!)
    const routes = {} as Record<
        'queue' | 'overview' | 'botAbout' | 'projectBots',
        {
            files: string[]
            rawBytes: number
            gzipBytes: number
            budgetGzipBytes: number
            withinBudget: boolean
            includesProviderRegistry: boolean
        }
    >
    for (const [name, budgetGzipBytes] of [
        ['queue', WEB_QUEUE_JS_BUDGET_BYTES],
        ['overview', WEB_OVERVIEW_JS_BUDGET_BYTES],
        ['botAbout', WEB_BOT_ABOUT_JS_BUDGET_BYTES],
        ['projectBots', WEB_PROJECT_BOTS_JS_BUDGET_BYTES],
    ] as const) {
        const measure = await measureWebRoute(manifest, applicationEntry!, routeEntries[name]!)
        const includesProviderRegistry = measure.files.some(
            file =>
                file.startsWith('assets/registry-') &&
                (measure.fileSizes.get(file) ?? 0) > PROVIDER_REGISTRY_MINIMUM_BYTES
        )
        routes[name] = {
            files: measure.files,
            rawBytes: measure.rawBytes,
            gzipBytes: measure.gzipBytes,
            budgetGzipBytes,
            withinBudget: measure.gzipBytes <= budgetGzipBytes && !includesProviderRegistry,
            includesProviderRegistry,
        }
    }

    return {
        entryScreen: '/login',
        files: login.files,
        rawBytes: login.rawBytes,
        gzipBytes: login.gzipBytes,
        routes,
    }
}

if (Bun.argv.includes('--web-only')) {
    const web = await measureWebInitialJavaScript()
    const withinBudget =
        web.gzipBytes <= WEB_INITIAL_JS_BUDGET_BYTES &&
        Object.values(web.routes).every(route => route.withinBudget)
    console.log(
        JSON.stringify(
            {
                ...web,
                budgetGzipBytes: WEB_INITIAL_JS_BUDGET_BYTES,
                withinBudget,
            },
            null,
            2
        )
    )
    process.exit(Bun.argv.includes('--check') && !withinBudget ? 1 : 0)
}

if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('The reference footprint measurement requires Linux x64')
}

const temporaryDirectory = await mkdtemp(join(tmpdir(), 'postdot-footprint-'))

try {
    if (Bun.argv.includes('--api-only')) {
        const samples: RuntimeSample[] = []
        for (let index = 0; index < RUNTIME_SAMPLES; index += 1) {
            samples.push(
                await measureRuntimeSample(join(temporaryDirectory, `sample-${index}.sqlite`))
            )
        }
        const result = summarizeIdleMemory(samples)
        console.log(JSON.stringify(result, null, 2))
        if (Bun.argv.includes('--check') && (!result.withinTarget || !result.withinHardCeiling)) {
            process.exitCode = 1
        }
    } else {
        await measureFullFootprint(temporaryDirectory)
    }
} finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
}

async function measureFullFootprint(temporaryDirectory: string) {
    const fixtureBuild = await Bun.build({
        entrypoints: ['scripts/fixtures/publication-job.ts'],
        outdir: temporaryDirectory,
        target: 'bun',
        minify: true,
    })
    if (!fixtureBuild.success) {
        throw new AggregateError(fixtureBuild.logs, 'Could not build the publication fixture')
    }

    const fixturePath = join(temporaryDirectory, 'publication-job.js')
    // The entry plus the chunks it loads on demand.
    let apiArtifactBytes = 0
    for await (const file of new Bun.Glob('*.js').scan('apps/api/dist'))
        apiArtifactBytes += Bun.file(join('apps/api/dist', file)).size
    const web = await measureWebInitialJavaScript()
    const runtimeSamples: RuntimeSample[] = []
    const publicationJobSamples: PublicationJobSample[] = []

    for (let index = 0; index < RUNTIME_SAMPLES; index += 1) {
        runtimeSamples.push(
            await measureRuntimeSample(join(temporaryDirectory, `sample-${index}.sqlite`))
        )
        publicationJobSamples.push(
            await measurePublicationJobSample(
                fixturePath,
                join(temporaryDirectory, `publication-job-${index}.sqlite`)
            )
        )
    }

    const startupSamples = runtimeSamples.map(sample => sample.startupMilliseconds)
    const publicationJobPeakSamples = publicationJobSamples.map(sample => sample.peakRssKib)
    const publicationJobIncreaseSamples = publicationJobSamples.map(
        sample => sample.peakIncreaseKib
    )
    const result = {
        environment: {
            platform: process.platform,
            architecture: process.arch,
            cpu: cpus()[0]?.model ?? 'unknown',
            bunVersion: Bun.version,
        },
        method: {
            command: 'bun run measure:footprint',
            buildMode: 'production',
            fixture: 'empty SQLite database per runtime sample',
            publicationJobFixture: 'one confirmed no-network publication through SQLite',
            runtimeSamples: RUNTIME_SAMPLES,
            warmupMilliseconds: WARMUP_MILLISECONDS,
        },
        metrics: {
            apiArtifact: {
                bytes: apiArtifactBytes,
                budgetBytes: API_ARTIFACT_BUDGET_BYTES,
                withinBudget: apiArtifactBytes <= API_ARTIFACT_BUDGET_BYTES,
            },
            webInitialJavaScript: {
                ...web,
                budgetGzipBytes: WEB_INITIAL_JS_BUDGET_BYTES,
                withinBudget:
                    web.gzipBytes <= WEB_INITIAL_JS_BUDGET_BYTES &&
                    Object.values(web.routes).every(route => route.withinBudget),
            },
            coldStartToHealthy: {
                samplesMilliseconds: startupSamples,
                medianMilliseconds: round(median(startupSamples)),
            },
            idleResidentMemory: summarizeIdleMemory(runtimeSamples),
            publicationJobPeakResidentMemory: {
                samplesKib: publicationJobPeakSamples,
                medianKib: round(median(publicationJobPeakSamples)),
                maximumKib: Math.max(...publicationJobPeakSamples),
                increaseSamplesKib: publicationJobIncreaseSamples,
                medianIncreaseKib: round(median(publicationJobIncreaseSamples)),
            },
        },
    }

    console.log(JSON.stringify(result, null, 2))
}
