// Idle memory, time to ready and disk of released Postdot images. Three rounds; in a round the
// installations run side by side, each with a fresh volume and nothing else inside.
//   bun measure.ts <rounds>
// It only touches containers and volumes named postdot-footprint-*.
import { appendFile, writeFile } from 'node:fs/promises'
const only = process.argv[3]
const out = new URL(only === undefined ? './out/' : `./out-${only}/`, import.meta.url).pathname
const cases: Case[] = [
    { key: '0.6.0-empty', tag: '0.6.0', posts: 0 },
    { key: '0.7.0-empty', tag: '0.7.0', posts: 0 },
    { key: '0.8.0-empty', tag: '0.8.0', posts: 0 },
    { key: '0.10.0-empty', tag: '0.10.0', posts: 0 },
    { key: '0.11.1-empty', tag: '0.11.1', posts: 0 },
    { key: 'alpha7-empty', tag: '0.1.0-alpha.7', posts: 0 },
    { key: '0.5.0-empty', tag: '0.5.0', posts: 0 },
    { key: '0.12.0-empty', tag: '0.12.0', posts: 0 },
    { key: '0.12.0-5000', tag: '0.12.0', posts: 5000 },
    // The same, after ten minutes' worth of work in Studio, then left alone for a minute.
    { key: '0.12.0-used', tag: '0.12.0', posts: 5000, use: true },
    { key: '0.5.0-used', tag: '0.5.0', posts: 5000, use: true },
].filter(({ key }) => only === undefined || only.split(',').includes(key))
type Case = { key: string; tag: string; posts: number; use?: boolean }
const rounds = Number(process.argv[2] ?? 3)
const samples = 16
await Bun.$`mkdir -p ${out}`
const secret = () => crypto.getRandomValues(new Uint8Array(32)).toHex()
const sh = async (args: string[]) =>
    (await Bun.$`docker ${args}`.nothrow().quiet()).stdout.toString().trim()
const log = (line: string) => appendFile(out + 'log.txt', `${new Date().toISOString()} ${line}\n`)
await writeFile(out + 'samples.csv', 'round,case,sample,mem_bytes,swap_bytes,anon_bytes\n')
await writeFile(out + 'runs.csv', 'round,case,ready_ms,seed_ms,db_bytes\n')

/** What an afternoon in Studio asks: its files, the calendar, the list page by page, one post after the other. */
async function use(origin: string, headers: Record<string, string>, projectId: string) {
    const get = async (path: string) => {
        const r = await fetch(origin + path, { headers })
        const body = await r.text()
        if (!r.ok) throw new Error(`${path} ${r.status}`)
        return body
    }
    const html = await get('/')
    for (const [, file] of html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) await get(file!)
    for (let turn = 0; turn < 10; turn += 1) {
        let cursor = ''
        for (let page = 0; page < 10; page += 1) {
            const list = JSON.parse(
                await get(`/api/projects/${projectId}/publications?limit=100${cursor}`)
            )
            for (const { id } of list.publications.slice(0, 3))
                await get(`/api/projects/${projectId}/publications/${id}/editor`)
            if (!list.nextCursor) break
            cursor = `&cursor=${encodeURIComponent(list.nextCursor)}`
        }
        await get(`/api/projects/${projectId}/analytics?days=30`)
        await get(`/api/projects/${projectId}/channels`)
    }
}

async function seed(origin: string, name: string, posts: number) {
    const token = await sh(['exec', name, 'cat', '/data/bootstrap-token'])
    const headers: Record<string, string> = { origin, 'content-type': 'application/json' }
    const call = async (path: string, body: unknown, extra = {}) => {
        const r = await fetch(origin + path, {
            method: 'POST',
            headers: { ...headers, ...extra },
            body: JSON.stringify(body),
        })
        if (!r.ok) throw new Error(`${path} ${r.status} ${(await r.text()).slice(0, 300)}`)
        const set = r.headers.getSetCookie()
        if (set.length > 0) headers.cookie = set.map(v => v.split(';')[0]).join('; ')
        return (await r.json()) as any
    }
    await call(
        '/api/instance/bootstrap',
        {
            name: 'Avery Morgan',
            email: 'avery@example.test',
            password: 'a-long-measurement-password',
        },
        { 'x-postdot-bootstrap-token': token }
    )
    const { workspace } = await call('/api/workspaces', { name: 'Field Notes' })
    const { project } = await call('/api/projects', {
        name: 'Editorial',
        timeZone: 'UTC',
        workspaceId: workspace.id,
    })
    const { channel } = await call(`/api/projects/${project.id}/channels`, {
        name: 'Notes',
        profile: 'mastodon',
    })
    const day = 86_400_000
    let at = 0
    await Promise.all(
        Array.from({ length: 8 }, async () => {
            while (at < posts) {
                const n = at++
                await call(`/api/projects/${project.id}/posts`, {
                    title: `Dispatch ${n}`,
                    sourceContent: {
                        body: {
                            format: 'plain_text',
                            text: `Dispatch ${n}: what the tide left on the marsh this morning, and who came to look at it.`,
                        },
                        media: [],
                    },
                    publications: [
                        {
                            channelId: channel.id,
                            deliveryMode: 'manual',
                            scheduledAt: Date.now() + 30 * day + n * 600_000,
                        },
                    ],
                })
            }
        })
    )
    return { headers, projectId: project.id as string }
}

async function run(round: number, item: Case, port: number) {
    const name = `postdot-footprint-${item.key.replaceAll('.', '')}`
    await sh(['rm', '-f', name])
    await sh(['volume', 'rm', name])
    await sh(['volume', 'create', name])
    const origin = `http://127.0.0.1:${port}`
    const env = {
        NODE_ENV: 'production',
        PORT: '3000',
        DB_FILE_NAME: '/data/postdot.sqlite',
        POSTDOT_MIGRATIONS_DIR: '/app/migrations',
        POSTDOT_WEB_ASSETS_DIR: '/app/public',
        POSTDOT_MEDIA_DIRECTORY: '/data/media',
        LOG_PRETTY: 'false',
        LOG_LEVEL: 'error',
        POSTDOT_HTTP_PORT: '3000',
        BETTER_AUTH_URL: origin,
        POSTDOT_WEB_ORIGIN: origin,
        BETTER_AUTH_SECRET: secret(),
        POSTDOT_MEDIA_PUBLIC_URL_SECRET: secret(),
        POSTDOT_PUBLISHER_ENCRYPTION_KEY: secret(),
        POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'v1',
        POSTDOT_MEDIA_STORE: 'local',
        POSTDOT_MEDIA_STORE_ID: 'local-default',
    }
    const begun = performance.now()
    await sh([
        'run',
        '-d',
        '--name',
        name,
        '--init',
        '-p',
        `127.0.0.1:${port}:3000`,
        '-v',
        `${name}:/data`,
        ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        `ghcr.io/postdot/postdot:${item.tag}`,
    ])
    while (
        !(await fetch(origin + '/ready').then(
            r => r.ok,
            () => false
        ))
    ) {
        if (performance.now() - begun > 120_000)
            throw new Error(`${name} never ready: ${await sh(['logs', '--tail', '5', name])}`)
        await Bun.sleep(100)
    }
    const ready = Math.round(performance.now() - begun)
    let seeded = 0
    if (item.posts > 0) {
        const t = performance.now()
        const session = await seed(origin, name, item.posts)
        seeded = Math.round(performance.now() - t)
        // An installation is measured as it is found in the morning: restarted, holding its posts.
        await sh(['restart', name])
        while (
            !(await fetch(origin + '/ready').then(
                r => r.ok,
                () => false
            ))
        )
            await Bun.sleep(100)
        if (item.use) await use(origin, session.headers, session.projectId)
    }
    await log(`${round} ${item.key} ready ${ready} ms, seeded in ${seeded} ms`)
    await Bun.sleep(60_000)
    // docker stats leaves out what the host moved to swap: read the kernel's own accounts too.
    const id = await sh(['inspect', name, '--format', '{{.Id}}'])
    const group = `/sys/fs/cgroup/system.slice/docker-${id}.scope/`
    const number = async (file: string) => Number(await Bun.file(group + file).text())
    for (let sample = 1; sample <= samples; sample += 1) {
        const stat = await Bun.file(group + 'memory.stat').text()
        const field = (key: string) => Number(new RegExp(`^${key} (\\d+)`, 'm').exec(stat)![1])
        // What docker stats shows: all but the file cache the kernel can drop.
        const used = (await number('memory.current')) - field('inactive_file')
        await appendFile(
            out + 'samples.csv',
            `${round},${item.key},${sample},${used},${await number('memory.swap.current')},${field('anon')}\n`
        )
        await Bun.sleep(5_000)
    }
    const db = await sh([
        'exec',
        name,
        'sh',
        '-c',
        'du -cb /data/postdot.sqlite* | tail -1 | cut -f1',
    ])
    await appendFile(out + 'runs.csv', `${round},${item.key},${ready},${seeded},${db}\n`)
    await sh(['rm', '-f', name])
    await sh(['volume', 'rm', name])
}
for (let round = 1; round <= rounds; round += 1)
    await Promise.all(
        cases.map((item, i) =>
            run(round, item, 3931 + i).catch(e => log(`${round} ${item.key} FAILED ${e}`))
        )
    )
await log('done')
