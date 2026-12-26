/**
 * Product screenshots.
 *
 * Retakes the Studio pictures of the README and the public site
 * (`apps/docs/public/product/*`) from a disposable installation, in one command:
 *
 *     bun run screenshots
 *     bun run screenshots -- --only calendar,queue   # a subset of the views
 *     bun run screenshots -- --out /tmp/product      # write WebP/AVIF to another folder
 *     bun run screenshots -- --keep-png /tmp/shots   # also keep the lossless captures
 *
 * The postdot-release skill (documentation step) asks for this before every release.
 *
 * How it works
 *
 * 1. Starts an API and a Studio dev server on free loopback ports with a throwaway data
 *    directory, the way `playwright.config.ts` does for the e2e suite (the runtime helpers
 *    of `scripts/e2e-runtime.ts` and the API wrapper `scripts/e2e-api.ts` are reused).
 * 2. Seeds a demo workspace through the public HTTP API only: the account "Avery Morgan",
 *    the project "Field Notes Editorial", four channels (Mastodon, LinkedIn, Bluesky,
 *    Telegram), tags, and posts fanned out to those channels across March 2035: published,
 *    scheduled, a draft and one manual post that is due.
 * 3. Opens Studio in Chromium with the clock frozen at {@link FROZEN_NOW}, in light and in
 *    dark, and captures the calendar, queue, composer and post at 1440 and 390 px.
 *    The server clock cannot be moved, so the demo month lies years ahead of it, and the
 *    capture route normalizes the demo user/workspace/project ids (which seed avatars and
 *    monogram hues) and published timestamps so two runs produce identical images.
 * 4. Encodes each capture to the WebP and AVIF files the site references, using the view,
 *    theme and, for mobile and detail captures, a suffix before the theme.
 *
 * The Assistant has no model configured; the sidebar still shows the Studio/Assistant switch,
 * and every picture stays in Studio. No address, token or person other than the demo names is
 * used.
 *
 * Needs the Chromium of Playwright (`bunx playwright install chromium`), `magick`
 * (ImageMagick, WebP) and `avifenc` (the AVIF encoder) on the PATH.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
    chromium,
    request,
    type APIRequestContext,
    type Browser,
    type BrowserContext,
    type Page,
} from '@playwright/test'

import { seedInboxComments } from './demo-inbox'
import { createE2ERuntimeResources } from './e2e-runtime'
import { assistantQuestion, startDemoModel } from './product-assistant'
import { demoDesigns, posterName } from './product-designs'

const rootDirectory = resolve(import.meta.dirname, '..')
const outputDirectory = join(rootDirectory, 'apps/docs/public/product')

/** Wednesday 14 March 2035, 09:30 UTC: the "today" of every picture. */
const FROZEN_NOW = Date.UTC(2035, 2, 14, 9, 30)
export const DEMO_EMAIL = 'avery.morgan@example.test'
export const DEMO_PASSWORD = 'field-notes-demo-password'

/**
 * Fixed demo entity ids presented to Studio during capture. Production derives
 * user avatars and workspace/project monogram hues deterministically from each
 * entity's id, so keeping those ids constant here keeps every run identical
 * without altering production identity behavior.
 */
export const DEMO_IDENTITIES = {
    userId: '00000000-0000-4000-8000-000000000000',
    workspaceId: '00000000-0000-4000-8000-000000000001',
    projectId: '00000000-0000-4000-8000-000000000003',
} as const

export interface DemoIdentityMap {
    readonly userId: string
    readonly workspaceId: string
    readonly projectId: string
}

/** Replace demo ids with real ids (outbound) or real ids with demo ids (inbound). */
export function rewriteDemoIds(
    text: string,
    real: DemoIdentityMap,
    direction: 'to-real' | 'to-demo'
): string {
    const pairs: readonly (readonly [string, string])[] =
        direction === 'to-real'
            ? [
                  [DEMO_IDENTITIES.userId, real.userId],
                  [DEMO_IDENTITIES.workspaceId, real.workspaceId],
                  [DEMO_IDENTITIES.projectId, real.projectId],
              ]
            : [
                  [real.userId, DEMO_IDENTITIES.userId],
                  [real.workspaceId, DEMO_IDENTITIES.workspaceId],
                  [real.projectId, DEMO_IDENTITIES.projectId],
              ]
    let result = text
    for (const [from, to] of pairs) {
        if (from !== to && result.includes(from)) result = result.replaceAll(from, to)
    }
    return result
}

/**
 * Normalize published timestamps to the demo's scheduled March 2035 timestamps
 * so the post view never displays the wall-clock time of the seeding run.
 */
export function normalizeDemoTimestamps(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(normalizeDemoTimestamps)
    if (value === null || typeof value !== 'object') return value
    const record = value as Record<string, unknown>
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(record)) {
        next[key] = normalizeDemoTimestamps(entry)
    }
    if (
        next.state === 'published' &&
        typeof next.scheduledAt === 'number' &&
        typeof next.publishedAt === 'number'
    ) {
        next.publishedAt = next.scheduledAt
    }
    // The server plans the next run from its own day; the picture shows the demo's week.
    const schedule = next.schedule as { daysOfWeek?: number[]; hour: number; minute: number } | null
    if (typeof next.nextRunAt === 'number' && schedule?.daysOfWeek !== undefined) {
        const days = schedule.daysOfWeek
        const candidates = Array.from({ length: 8 }, (_, offset) =>
            Date.UTC(2035, 2, 14 + offset, schedule.hour, schedule.minute)
        )
        next.nextRunAt =
            candidates.find(at => at > FROZEN_NOW && days.includes(new Date(at).getUTCDay())) ??
            next.nextRunAt
    }
    return next
}

type Theme = 'light' | 'dark'
const themes: readonly Theme[] = ['light', 'dark']

const FULL = { width: 1440, height: 1000 } as const
const MOBILE = { width: 390, height: 844 } as const
const DETAIL_WIDTH = 1128

// ---------------------------------------------------------------------------------------
// Demo data
// ---------------------------------------------------------------------------------------

const channelDefinitions = [
    { key: 'mastodon', name: 'Field Notes on Mastodon', profile: 'mastodon' },
    { key: 'linkedin', name: 'Field Notes on LinkedIn', profile: 'linkedin' },
    { key: 'bluesky', name: 'Field Notes on Bluesky', profile: 'bluesky' },
    { key: 'telegram', name: 'Field Notes Dispatch', profile: 'telegram' },
] as const
type ChannelKey = (typeof channelDefinitions)[number]['key']

const tagNames = ['Newsletter', 'Behind the scenes', 'Announcement'] as const
type TagName = (typeof tagNames)[number]

interface DemoPost {
    readonly title: string
    readonly text: string
    /** Day of March 2035. */
    readonly day: number
    readonly hour: number
    readonly minute?: number
    readonly channels: readonly ChannelKey[]
    readonly mode: 'manual' | 'automatic'
    readonly status: 'published' | 'scheduled' | 'draft'
    readonly tags: readonly TagName[]
    readonly image?: 0 | 1
}

const demoPosts: readonly DemoPost[] = [
    {
        title: 'The spring issue is out',
        text: 'The spring issue of Field Notes is out: twelve dispatches from the salt marshes, a long read on tide tables and one very patient heron.',
        day: 2,
        hour: 9,
        channels: ['mastodon', 'linkedin', 'bluesky'],
        mode: 'manual',
        status: 'published',
        tags: ['Newsletter', 'Announcement'],
        image: 0,
    },
    {
        title: 'How a field report gets edited',
        text: 'Every report goes through three reads: facts, rhythm, then cuts. A short thread on how our editors work, with before and after examples.',
        day: 5,
        hour: 14,
        channels: ['linkedin', 'telegram'],
        mode: 'manual',
        status: 'published',
        tags: ['Behind the scenes'],
    },
    {
        title: 'Reader mail, February',
        text: 'Your replies to the winter issue, with our answers. Thank you to everyone who wrote about the tide tables.',
        day: 7,
        hour: 10,
        channels: ['mastodon', 'bluesky'],
        mode: 'manual',
        status: 'published',
        tags: ['Newsletter'],
    },
    {
        title: 'A morning at the tide gauge',
        text: 'Avery spent a morning with the volunteers who read the tide gauge by hand. The full story is in the spring issue.',
        day: 9,
        hour: 8,
        minute: 30,
        channels: ['mastodon', 'linkedin', 'telegram'],
        mode: 'manual',
        status: 'published',
        tags: ['Behind the scenes'],
        image: 1,
    },
    {
        title: 'Notes from the copy desk',
        text: 'Small rules we keep: one number per sentence, no adjective twice in a paragraph, and always name the place.',
        day: 12,
        hour: 16,
        channels: ['bluesky'],
        mode: 'manual',
        status: 'published',
        tags: [],
    },
    {
        title: 'Call for field photographs',
        text: 'We are looking for photographs of working harbours for the summer issue. Send up to five frames with a line about where and when.',
        day: 14,
        hour: 8,
        minute: 30,
        channels: ['mastodon', 'linkedin'],
        mode: 'manual',
        status: 'scheduled',
        tags: ['Announcement'],
        image: 0,
    },
    {
        title: 'Interview: the last ferry pilot',
        text: 'Forty years on the same crossing. Our interview with the ferry pilot who retires this month goes live on Friday.',
        day: 14,
        hour: 15,
        channels: ['linkedin', 'bluesky', 'telegram'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Newsletter'],
        image: 1,
    },
    {
        title: 'Where we publish, and why',
        text: 'A short note on why Field Notes is on four channels and what each one is for. Plain answers, no growth tricks.',
        day: 16,
        hour: 11,
        channels: ['mastodon', 'linkedin', 'bluesky', 'telegram'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Behind the scenes'],
    },
    {
        title: 'Spring issue: the long read',
        text: 'Tide tables are older than most countries. This week we publish the long read that explains how to read one.',
        day: 19,
        hour: 9,
        channels: ['mastodon', 'linkedin'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Newsletter'],
        image: 0,
    },
    {
        title: 'Meet the contributors',
        text: 'Six writers, three photographers and one illustrator made this issue. Meet them in a short series starting today.',
        day: 21,
        hour: 13,
        channels: ['bluesky', 'telegram'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Announcement'],
    },
    {
        title: 'Reading list for the week',
        text: 'Five pieces we kept coming back to this week, from a history of salt to an oral history of the night shift.',
        day: 23,
        hour: 10,
        channels: ['mastodon', 'linkedin', 'telegram'],
        mode: 'manual',
        status: 'scheduled',
        tags: ['Newsletter'],
        image: 1,
    },
    {
        title: 'Subscriber dispatch: March',
        text: 'The March dispatch for subscribers: two unpublished field recordings and a first look at the summer issue.',
        day: 26,
        hour: 9,
        channels: ['telegram'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Newsletter'],
    },
    {
        title: 'Summer issue pitch window',
        text: 'Pitches for the summer issue open on Monday. Send us a paragraph, a place and the reason it cannot wait.',
        day: 28,
        hour: 12,
        channels: ['mastodon', 'bluesky', 'linkedin'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Announcement'],
    },
    {
        title: 'Draft: year in review',
        text: 'A look back at a year of field reports, in numbers and in faces.',
        day: 30,
        hour: 9,
        channels: ['mastodon', 'linkedin'],
        mode: 'manual',
        status: 'draft',
        tags: [],
    },
]

// Only by-hand publications can be recorded as published through the API; automatic ones are
// published by the worker, which would need a real platform. So every published post is manual.

/** The scheduled post a reviewer is asked about. */
const reviewedTitle = 'Spring issue: the long read'

/** The post typed into the composer for the compose views. */
const composeText =
    'Less noise, more coastline. The spring issue of Field Notes is out now: twelve dispatches from the marshes, a long read on tide tables and one very patient heron.'

// ---------------------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------------------

interface Installation {
    readonly webOrigin: string
    /** The disposable installation database, for demo-only data seeding. */
    readonly databaseFile: string
    stop(): Promise<void>
}

export async function startInstallation(): Promise<Installation> {
    const runtime = await createE2ERuntimeResources({ ...process.env })
    const apiEnvironment: Record<string, string> = {
        ...(process.env as Record<string, string>),
        NODE_ENV: 'test',
        PORT: String(runtime.apiPort),
        DB_FILE_NAME: runtime.databaseFile,
        POSTDOT_E2E_DATA_DIRECTORY: runtime.dataDirectory,
        POSTDOT_E2E_API_PORT: String(runtime.apiPort),
        POSTDOT_E2E_WEB_PORT: String(runtime.webPort),
        POSTDOT_MIGRATIONS_DIR: join(rootDirectory, 'packages/db/migrations'),
        POSTDOT_MEDIA_STORE: 'local',
        POSTDOT_MEDIA_DIRECTORY: runtime.mediaDirectory,
        POSTDOT_MEDIA_STORE_ID: 'e2e-local',
        POSTDOT_WEB_ENABLED: 'true',
        POSTDOT_E2E_SEPARATE_STUDIO: 'false',
        POSTDOT_TRUSTED_PROXIES: '',
        BETTER_AUTH_URL: runtime.apiOrigin,
        BETTER_AUTH_SECRET: 'postdot-e2e-auth-secret-which-is-long-enough',
        POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-e2e-media-secret-which-is-long-enough',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY:
            '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'e2e-v1',
        POSTDOT_WEB_ORIGIN: runtime.webOrigin,
        LOG_LEVEL: 'silent',
        LOG_PRETTY: 'false',
    }
    // `e2e-api.ts` owns the data directory: it resets it on start and removes it on SIGTERM.
    const api = Bun.spawn(['bun', './scripts/e2e-api.ts'], {
        cwd: rootDirectory,
        env: apiEnvironment,
        stdout: 'ignore',
        stderr: 'inherit',
    })
    const web = Bun.spawn(
        [
            'bun',
            'run',
            '--cwd',
            'apps/web',
            'dev',
            '--',
            '--host',
            '127.0.0.1',
            '--port',
            String(runtime.webPort),
        ],
        {
            cwd: rootDirectory,
            env: {
                ...(process.env as Record<string, string>),
                POSTDOT_API_ORIGIN: runtime.apiOrigin,
                POSTDOT_VERSION: '',
                POSTDOT_REVISION: '',
                NODE_ENV: 'test',
            },
            stdout: 'ignore',
            stderr: 'inherit',
        }
    )

    let stopped = false
    const stop = async () => {
        if (stopped) return
        stopped = true
        web.kill('SIGTERM')
        api.kill('SIGTERM')
        await Promise.all([web.exited, api.exited])
        // Safety net: the API wrapper removes the directory itself.
        await rm(runtime.dataDirectory, { recursive: true, force: true })
    }
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.once(signal, () => void stop().then(() => process.exit(1)))
    }

    try {
        await waitForUrl(`${runtime.webOrigin}/`, 180_000)
        await waitForUrl(`${runtime.webOrigin}/api/auth/get-session`, 60_000)
    } catch (error) {
        await stop()
        throw error
    }
    return { webOrigin: runtime.webOrigin, databaseFile: runtime.databaseFile, stop }
}

async function waitForUrl(url: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    let last: unknown
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url)
            if (response.ok) return
            last = new Error(`${url} answered ${response.status}`)
        } catch (error) {
            last = error
        }
        await Bun.sleep(500)
    }
    throw new Error(`${url} did not become ready: ${String(last)}`)
}

// ---------------------------------------------------------------------------------------
// Seeding (public HTTP API only)
// ---------------------------------------------------------------------------------------

interface Seeded {
    readonly identities: DemoIdentityMap
    readonly publishedChannelId: string
    /** The page a reviewer without an account opens for one scheduled post. */
    readonly reviewPath: string
    /** A cover the composer view attaches, as a person would from their disk. */
    readonly attachment: Buffer
    readonly storageState: Awaited<ReturnType<APIRequestContext['storageState']>>
}

async function send<T>(
    api: APIRequestContext,
    method: 'PATCH' | 'POST' | 'PUT',
    path: string,
    data?: unknown
): Promise<T> {
    const response = await api.fetch(path, { method, ...(data === undefined ? {} : { data }) })
    if (!response.ok()) {
        throw new Error(`${method} ${path} answered ${response.status()}: ${await response.text()}`)
    }
    return (await response.json()) as T
}

/** A neutral, text-only cover so attached media look like an editorial post. */
async function renderCover(browser: Browser, photo: string, line: string): Promise<Buffer> {
    const page = await browser.newPage({ viewport: { width: 1200, height: 675 } })
    const picture = await Bun.file(
        new URL(`../apps/docs/public/photos/${photo}.webp`, import.meta.url)
    ).bytes()
    await page.setContent(
        `<body style="margin:0;width:1200px;height:675px;display:flex;flex-direction:column;justify-content:flex-end;box-sizing:border-box;padding:64px;font-family:Georgia,serif;color:#fff;text-shadow:0 2px 28px rgb(0 0 0 / 55%);background:linear-gradient(transparent 35%,rgb(0 0 0 / 45%)),url(data:image/webp;base64,${picture.toBase64()}) center/cover">
            <div style="font:600 26px/1 sans-serif;letter-spacing:.2em;text-transform:uppercase">Field Notes</div>
            <div style="margin-top:24px;font-size:78px;line-height:1.05;max-width:900px">${line}</div>
        </body>`
    )
    const png = await page.screenshot({ type: 'png' })
    await page.close()
    return png
}

/**
 * `today` stands for 14 March 2035, the day of the pictures: the demo passes the real date,
 * so that its plan surrounds the day it is opened.
 */
export async function seed(
    browser: Browser,
    webOrigin: string,
    today: number = FROZEN_NOW
): Promise<Seeded> {
    const shift = Math.floor(today / 86_400_000) - Math.floor(FROZEN_NOW / 86_400_000)
    const api = await request.newContext({ baseURL: webOrigin })
    const signedUp = await send<{ user?: { id: string } }>(api, 'POST', '/api/auth/sign-up/email', {
        name: 'Avery Morgan',
        email: DEMO_EMAIL,
        password: DEMO_PASSWORD,
    })
    let userId = signedUp.user?.id
    if (userId === undefined) {
        const sessionResponse = await api.get('/api/auth/get-session')
        if (!sessionResponse.ok()) {
            throw new Error(`GET /api/auth/get-session answered ${sessionResponse.status()}`)
        }
        userId = ((await sessionResponse.json()) as { user?: { id: string } }).user?.id
    }
    if (userId === undefined) throw new Error('The demo user id was not returned')
    const { workspace } = await send<{ workspace: { id: string } }>(
        api,
        'POST',
        '/api/workspaces',
        {
            name: 'Field Notes',
        }
    )
    const { project } = await send<{ project: { id: string } }>(api, 'POST', '/api/projects', {
        name: 'Field Notes Editorial',
        timeZone: 'UTC',
        workspaceId: workspace.id,
    })
    const projectId = project.id

    // Two clients, each carrying one project, so the switcher groups them.
    const { client: northPier } = await send<{ client: { id: string } }>(
        api,
        'POST',
        `/api/workspaces/${workspace.id}/clients`,
        { name: 'North Pier', color: 210 }
    )
    const { client: atelierRue } = await send<{ client: { id: string } }>(
        api,
        'POST',
        `/api/workspaces/${workspace.id}/clients`,
        { name: 'Atelier Rue', color: 28 }
    )
    await send(api, 'PATCH', `/api/projects/${projectId}/client`, { clientId: northPier.id })
    await send(api, 'POST', '/api/projects', {
        name: 'Harbor Journal',
        timeZone: 'UTC',
        workspaceId: workspace.id,
        clientId: atelierRue.id,
    })

    const channelIds = new Map<ChannelKey, string>()
    for (const channel of channelDefinitions) {
        const { channel: created } = await send<{ channel: { id: string } }>(
            api,
            'POST',
            `/api/projects/${projectId}/channels`,
            { name: channel.name, profile: channel.profile }
        )
        channelIds.set(channel.key, created.id)
    }

    const tagIds = new Map<TagName, string>()
    for (const name of tagNames) {
        const { tag } = await send<{ tag: { id: string } }>(
            api,
            'POST',
            `/api/projects/${projectId}/tags`,
            { name }
        )
        tagIds.set(name, tag.id)
    }

    const covers = [
        await renderCover(browser, 'low-tide', 'Tide tables, read slowly'),
        await renderCover(browser, 'boats', 'A morning at the gauge'),
    ]
    const uploadImage = async (originalFilename: string, contentType: string, bytes: Buffer) => {
        const upload = await send<{ upload: { intentId: string } }>(
            api,
            'POST',
            `/api/projects/${projectId}/media/uploads`,
            {
                originalFilename,
                contentType,
                expectedSize: bytes.length,
                defaultAccessibilityText: 'A Field Notes cover card with the title of the post',
            }
        )
        const path = `/api/projects/${projectId}/media/uploads/${upload.upload.intentId}`
        const put = await api.put(path, { data: bytes })
        if (!put.ok()) throw new Error(`PUT ${path} answered ${put.status()}`)
        const finalized = await send<{ media: { asset: { id: string } } }>(
            api,
            'POST',
            `${path}/finalize`
        )
        return finalized.media.asset.id
    }
    const assetIds: string[] = []
    for (const [index, bytes] of covers.entries())
        assetIds.push(await uploadImage(`field-notes-cover-${index + 1}.png`, 'image/png', bytes))

    const photo = await uploadImage(
        'low-water.webp',
        'image/webp',
        Buffer.from(await Bun.file(join(rootDirectory, 'apps/docs/public/photos/bay.webp')).bytes())
    )
    const designs = `/api/projects/${projectId}/image-designs`
    for (const { name, isTemplate, changes } of demoDesigns(photo)) {
        const { design } = await send<{ design: { id: string; revision: number } }>(
            api,
            'POST',
            `${designs}/compose`,
            { name, changes }
        )
        if (isTemplate)
            await send(api, 'PATCH', `${designs}/${design.id}`, {
                isTemplate,
                revision: design.revision,
            })
    }

    let publishedChannelId: string | undefined
    let reviewedId: string | undefined
    for (const [postIndex, post] of demoPosts.entries()) {
        const planned = Date.UTC(2035, 2, post.day + shift, post.hour, post.minute ?? 0)
        // A schedule cannot start in the past; these are recorded as published right away.
        const first = shift !== 0 && planned <= today ? today + (postIndex + 5) * 60_000 : planned
        const imageId = post.image === undefined ? undefined : assetIds[post.image]
        const created = await send<{ publications: { id: string; channelId: string }[] }>(
            api,
            'POST',
            `/api/projects/${projectId}/posts`,
            {
                title: post.title,
                sourceContent: {
                    body: { format: 'plain_text', text: post.text },
                    media:
                        imageId === undefined
                            ? []
                            : [
                                  {
                                      assetId: imageId,
                                      accessibilityText: `Cover card for ${post.title}`,
                                  },
                              ],
                },
                publications: post.channels.map((key, index) => ({
                    channelId: channelIds.get(key),
                    deliveryMode: post.mode,
                    // Channels of one post are staggered, as the composer does.
                    scheduledAt: post.status === 'draft' ? null : first + index * 10 * 60_000,
                })),
            }
        )
        if (post.title === reviewedTitle) reviewedId = created.publications[0]?.id
        for (const [publicationIndex, publication] of created.publications.entries()) {
            if (post.status === 'published') {
                if (publication.channelId === channelIds.get('mastodon') && imageId) {
                    publishedChannelId ??= publication.id
                }
                const channelKey = post.channels[publicationIndex] ?? `channel-${publicationIndex}`
                // Recorded by hand: nothing reaches a real platform.
                await send(
                    api,
                    'POST',
                    `/api/projects/${projectId}/publications/${publication.id}/publish`,
                    {
                        externalUrl: `https://example.test/field-notes/post-${postIndex + 1}-${channelKey}`,
                    }
                )
            }
            if (post.tags.length > 0) {
                await send(
                    api,
                    'PUT',
                    `/api/projects/${projectId}/publications/${publication.id}/tags`,
                    { tagIds: post.tags.map(name => tagIds.get(name)) }
                )
            }
        }
    }

    await send(api, 'POST', `/api/projects/${projectId}/automations`, {
        name: 'Morning comment check',
        instructions:
            'Check new comments each morning. Draft a reply to each one for review, in our tone.',
        triggerKind: 'schedule',
        schedule: { daysOfWeek: [1, 2, 3, 4, 5], hour: 8, minute: 30, timeZone: 'UTC' },
        allowedActions: ['draft'],
    })
    await send(api, 'POST', `/api/projects/${projectId}/automations`, {
        name: 'Friday digest outline',
        instructions: 'Outline the weekly digest from the posts we published. Publish nothing.',
        triggerKind: 'schedule',
        schedule: { daysOfWeek: [5], hour: 14, minute: 0, timeZone: 'UTC' },
        allowedActions: ['draft'],
    })
    if (!reviewedId) throw new Error('No post to review was seeded')
    const { path: reviewPath } = await send<{ path: string }>(
        api,
        'POST',
        `/api/projects/${projectId}/publications/${reviewedId}/review-links`,
        { reviewerName: 'Camille Roux', expiresInDays: 30 }
    )

    // Recording work by hand raises notifications; the pictures should show a quiet bell.
    const notifications = await api.get(`/api/projects/${projectId}/notifications`)
    if (notifications.ok()) {
        const body = (await notifications.json()) as { notifications?: { id: string }[] }
        for (const notification of body.notifications ?? []) {
            await api.post(`/api/projects/${projectId}/notifications/${notification.id}/read`)
        }
    }

    const storageState = await api.storageState()
    await api.dispose()
    if (!publishedChannelId) throw new Error('No published Mastodon example was seeded')
    return {
        identities: { userId, workspaceId: workspace.id, projectId },
        publishedChannelId,
        reviewPath,
        attachment: covers[0]!,
        storageState,
    }
}

// ---------------------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------------------

const viewNames = [
    'calendar',
    'queue',
    'compose',
    'post',
    'editor',
    'designs',
    'assistant',
    'channels',
    'channel-picker',
    'inbox',
    'automations',
    'review',
] as const
type View = (typeof viewNames)[number]

/** Both the full window and, for calendar and queue, the crop the home page shows. */
interface Shot {
    readonly file: string
    readonly png: Buffer
}

async function newContext(
    browser: Browser,
    webOrigin: string,
    theme: Theme,
    storageState: Seeded['storageState']
): Promise<BrowserContext> {
    const context = await browser.newContext({
        baseURL: webOrigin,
        viewport: FULL,
        deviceScaleFactor: 1,
        colorScheme: theme,
        reducedMotion: 'reduce',
        locale: 'en-US',
        timezoneId: 'UTC',
        storageState,
    })
    await context.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    return context
}

/** No skeleton, spinner, toast or pending request, and the fonts and images are in. */
async function settle(page: Page): Promise<void> {
    await page.mouse.move(0, 0)
    await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(
        () =>
            document.querySelectorAll(
                '[data-slot="skeleton"], .animate-pulse, .animate-spin, [aria-busy="true"], [data-sonner-toast], [data-slot="toast"]'
            ).length === 0
    )
    await page.evaluate(() =>
        Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})))
    )
    await page.waitForTimeout(800)
}

/**
 * The detail crops keep the size the public site lays out (`public-screenshot.tsx`). The
 * content column grows with the window, so narrow the window until that column is exactly
 * {@link DETAIL_WIDTH} wide; a fixed clip would cut the right border of the calendar or table.
 */
async function narrowToDetail(page: Page): Promise<void> {
    const main = await page.locator('main').first().boundingBox()
    if (main === null) throw new Error('The page has no main region')
    const padding = await page
        .locator('main')
        .first()
        .evaluate(element => {
            const style = getComputedStyle(element)
            return Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
        })
    const contentWidth = main.width - padding
    await page.setViewportSize({
        width: Math.round(FULL.width - (contentWidth - DETAIL_WIDTH)),
        height: FULL.height,
    })
    await settle(page)
}

async function openView(page: Page, projectId: string, path: string): Promise<void> {
    await page.goto(`/dashboard/projects/${projectId}/${path}`)
    await page.getByRole('link', { name: 'Overview', exact: true }).first().waitFor()
}

function isAbandonedRouteError(error: unknown): boolean {
    return /disposed|closed|ended/i.test(String(error))
}

async function takeView(
    context: BrowserContext,
    seeded: Seeded,
    view: View,
    theme: Theme
): Promise<Shot[]> {
    // A streamed conversation cannot be rewritten, so its page keeps the real ids.
    const identities = view === 'assistant' ? DEMO_IDENTITIES : seeded.identities
    const page = await context.newPage()
    // A conversation carries the time of the server, which cannot be moved.
    await page.clock.setFixedTime(view === 'assistant' ? Date.now() : FROZEN_NOW)
    await page.route('**/api/**', async route => {
        const request = route.request()
        const requestUrl = request.url()
        const realUrl = rewriteDemoIds(requestUrl, identities, 'to-real')
        const pathname = new URL(requestUrl).pathname

        // SSE streams and binary media uploads/content never carry JSON ids to rewrite.
        if (
            pathname.endsWith('/events') ||
            pathname === '/api/assistant/stream' ||
            (request.method() === 'PUT' && pathname.includes('/media/uploads/'))
        ) {
            await route.continue({ url: realUrl }).catch(error => {
                if (!isAbandonedRouteError(error)) throw error
            })
            return
        }

        // Manual posts whose time has passed at the frozen "now" are due. The server keeps its
        // real clock, which is years behind the demo month, so it lists none: answer with the
        // real posts it returned, selected by the frozen clock.
        if (pathname === `/api/projects/${DEMO_IDENTITIES.projectId}/publications/due`) {
            try {
                const listing = await route.fetch({
                    url: new URL(`/api/projects/${identities.projectId}/publications`, requestUrl)
                        .href,
                })
                const text = rewriteDemoIds(await listing.text(), identities, 'to-demo')
                const body = normalizeDemoTimestamps(JSON.parse(text)) as {
                    publications: {
                        deliveryMode: string
                        state: string
                        scheduledAt: number | null
                    }[]
                }
                await route.fulfill({
                    json: {
                        publications: body.publications.filter(
                            publication =>
                                publication.deliveryMode === 'manual' &&
                                publication.state === 'scheduled' &&
                                publication.scheduledAt !== null &&
                                publication.scheduledAt <= FROZEN_NOW
                        ),
                    },
                })
            } catch (error) {
                if (!isAbandonedRouteError(error)) throw error
            }
            return
        }

        const requestContentType = request.headers()['content-type'] ?? ''
        const rawBody = requestContentType.includes('application/json') ? request.postData() : null
        const rewrittenPostData =
            rawBody === null ? undefined : rewriteDemoIds(rawBody, identities, 'to-real')

        try {
            const response = await route.fetch({
                url: realUrl,
                ...(rewrittenPostData === undefined ? {} : { postData: rewrittenPostData }),
            })
            const contentType = response.headers()['content-type'] ?? ''
            if (!contentType.includes('application/json')) {
                await route.fulfill({ response })
                return
            }
            const rawResponse = await response.text()
            if (rawResponse.trim() === '') {
                await route.fulfill({ response, body: rawResponse })
                return
            }
            const rewritten = rewriteDemoIds(rawResponse, identities, 'to-demo')
            const normalized = normalizeDemoTimestamps(JSON.parse(rewritten))
            await route.fulfill({ response, json: normalized })
        } catch (error) {
            if (!isAbandonedRouteError(error)) throw error
        }
    })
    try {
        return await capture(page, seeded, view, theme)
    } catch (error) {
        const file = join(tmpdir(), `product-screenshots-failure-${view}-${theme}.png`)
        await page.screenshot({ path: file }).catch(() => undefined)
        throw new Error(`The ${view} view (${theme}) failed; the page is in ${file}`, {
            cause: error,
        })
    } finally {
        await page.close()
    }
}

async function capture(page: Page, seeded: Seeded, view: View, theme: Theme): Promise<Shot[]> {
    const { projectId } = view === 'assistant' ? seeded.identities : DEMO_IDENTITIES
    const shots: Shot[] = []
    const full = async (name: View | `${View}-mobile`) =>
        shots.push({
            file: `${name}-${theme}`,
            png: await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' }),
        })
    if (view === 'calendar') {
        await openView(page, projectId, 'overview?view=month')
        await page
            .locator('[data-calendar="reui"] [data-slot="event-calendar-event"]')
            .first()
            .waitFor()
        await settle(page)
        await full('calendar')
        await page.setViewportSize(MOBILE)
        await settle(page)
        await full('calendar-mobile')
        await page.setViewportSize(FULL)
        await narrowToDetail(page)
        const box = await page.locator('[data-calendar="reui"]').boundingBox()
        if (box === null) throw new Error('The calendar has no box')
        shots.push({
            file: `calendar-detail-${theme}`,
            png: await page.screenshot({
                type: 'png',
                animations: 'disabled',
                clip: { x: box.x, y: box.y, width: DETAIL_WIDTH, height: 720 },
            }),
        })
    } else if (view === 'queue') {
        await openView(page, projectId, 'queue')
        await page.locator('a[data-publication-edit-link="true"]').first().waitFor()
        await settle(page)
        await full('queue')
        await page.setViewportSize(MOBILE)
        await settle(page)
        await full('queue-mobile')
        await page.setViewportSize(FULL)
        await narrowToDetail(page)
        const box = await page.getByRole('tablist').first().boundingBox()
        if (box === null) throw new Error('The queue has no tabs')
        shots.push({
            file: `queue-detail-${theme}`,
            png: await page.screenshot({
                type: 'png',
                animations: 'disabled',
                clip: { x: box.x, y: box.y, width: DETAIL_WIDTH, height: 700 },
            }),
        })
    } else if (view === 'post') {
        await openView(page, projectId, `publications/${seeded.publishedChannelId}`)
        await page.getByText('Field Notes on Mastodon', { exact: true }).first().waitFor()
        await page.waitForFunction(
            () => {
                const uploads = Array.from(document.querySelectorAll('img')).filter(image =>
                    image.currentSrc.includes('/media/')
                )
                return (
                    uploads.length >= 1 &&
                    uploads.every(image => image.complete && image.naturalWidth > 0)
                )
            },
            undefined,
            { timeout: 20_000 }
        )
        await settle(page)
        await full('post')
        await page.setViewportSize(MOBILE)
        await settle(page)
        await full('post-mobile')
    } else if (view === 'editor') {
        await openView(page, projectId, 'media')
        await page.getByRole('tab', { name: 'Designs', exact: true }).click()
        await page.getByRole('button', { name: posterName, exact: true }).click()
        const layer = page.getByRole('button', { name: /Tide tables/ }).first()
        await layer.waitFor()
        await settle(page)
        await layer.click()
        await page.waitForTimeout(500)
        await full('editor')
    } else if (view === 'designs') {
        await openView(page, projectId, 'media')
        await page.getByRole('tab', { name: 'Designs', exact: true }).click()
        await page.locator('[data-image-designs] img').first().waitFor()
        await settle(page)
        await full('designs')
    } else if (view === 'channels') {
        await openView(page, projectId, 'channels')
        await page.getByText('Field Notes Dispatch', { exact: true }).first().waitFor()
        await settle(page)
        await full('channels')
    } else if (view === 'channel-picker') {
        await openView(page, projectId, 'channels')
        await page
            .getByRole('button', { name: /add channel/i })
            .first()
            .click()
        await page.getByRole('dialog').waitFor()
        await settle(page)
        await full('channel-picker')
    } else if (view === 'inbox') {
        await openView(page, projectId, 'inbox')
        await page.getByText('Which archive did they come from?').waitFor()
        await settle(page)
        await full('inbox')
    } else if (view === 'automations') {
        await openView(page, projectId, 'automations')
        await page.getByText('Morning comment check', { exact: true }).first().waitFor()
        await settle(page)
        await full('automations')
    } else if (view === 'review') {
        await page.goto(seeded.reviewPath)
        await page.getByRole('heading', { name: 'Review this post' }).waitFor()
        const cover = page.locator('img[src*="/media/public/"]').first()
        await cover.scrollIntoViewIfNeeded()
        await page.waitForFunction(() =>
            Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)
        )
        // The link lives 30 days of the server's clock, years before the demo month.
        await page.evaluate(() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
            while (walker.nextNode()) {
                const node = walker.currentNode
                if (node.nodeValue?.includes('stops working on'))
                    node.nodeValue = 'This link stops working on April 13, 2035.'
            }
        })
        await settle(page)
        await full('review')
    } else if (view === 'assistant') {
        await openView(page, projectId, 'overview')
        await page.getByRole('button', { name: 'Assistant', exact: true }).first().click()
        await page.getByRole('button', { name: 'New conversation', exact: true }).first().click()
        const field = page.getByRole('textbox', { name: /message/i }).first()
        await field.fill(assistantQuestion)
        await field.press('Enter')
        await page.locator('[data-assistant-block="image-design"] img').waitFor()
        await page.getByText('Shall I draft the post').waitFor()
        await settle(page)
        await full('assistant')
    } else {
        await openView(page, projectId, 'publications/new?date=2035-03-15&time=10:00')
        const editor = page.locator('[contenteditable="true"]').first()
        await editor.waitFor()
        // Every channel of the project, then the words, then a picture.
        for (const channel of channelDefinitions.slice(1)) {
            await page.getByRole('button', { name: `Add ${channel.name}`, exact: true }).click()
        }
        await editor.click()
        await page.keyboard.type(composeText)
        await page.locator('input[type="file"]').first().setInputFiles({
            name: 'field-notes-cover.png',
            mimeType: 'image/png',
            buffer: seeded.attachment,
        })
        // The preview and the thumbnail show the real upload, never blurrier than their box.
        await page.waitForFunction(
            () => {
                const uploads = Array.from(document.querySelectorAll('img')).filter(image =>
                    image.currentSrc.includes('/media/')
                )
                return (
                    uploads.length >= 2 &&
                    uploads.every(
                        image =>
                            image.complete &&
                            image.naturalWidth >= image.clientWidth * window.devicePixelRatio
                    )
                )
            },
            undefined,
            { timeout: 20_000 }
        )
        // Wait for the composer's debounced draft autosave to finish so the capture
        // never catches a transient "Saving…" state between runs.
        await page
            .locator('#new-publication-autosave-status')
            .filter({ hasText: 'Draft saved' })
            .waitFor({ timeout: 20_000 })
        await settle(page)
        await full('compose')
        await page.setViewportSize(MOBILE)
        await settle(page)
        await full('compose-mobile')
        if (theme === 'light') {
            // The dark capture starts with the same empty composer.
            await page.setViewportSize(FULL)
            await page.reload()
            // A restored draft shows a banner whose Start over asks for confirmation (PUB-10),
            // and the toolbar carries the same label, so the banner's copy is the one to take.
            const bannerStartOver = page
                .getByRole('status')
                .getByRole('button', { name: 'Start over', exact: true })
            const startOver =
                (await bannerStartOver.count()) > 0
                    ? bannerStartOver
                    : page.getByRole('button', { name: 'Start over', exact: true })
            await startOver.first().click()
            const discard = page.getByRole('dialog').getByRole('button', { name: /discard/i })
            if ((await discard.count()) > 0) await discard.first().click()
            await page.locator('[data-new-publication-restored]').waitFor({ state: 'hidden' })
        }
    }
    return shots
}

// ---------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------

async function encode(
    shot: Shot,
    targetDirectory: string,
    keepPng: string | undefined
): Promise<string[]> {
    const scratch = await mkdtemp(join(tmpdir(), 'postdot-shot-'))
    try {
        const png = join(scratch, `${shot.file}.png`)
        await writeFile(png, shot.png)
        const webp = join(targetDirectory, `${shot.file}.webp`)
        const avif = join(targetDirectory, `${shot.file}.avif`)
        await Bun.$`magick ${png} -strip -define webp:method=6 -quality 80 ${webp}`.quiet()
        await Bun.$`avifenc --jobs all --speed 4 --min 20 --max 42 ${png} ${avif}`.quiet()
        if (keepPng !== undefined) await Bun.write(join(keepPng, `${shot.file}.png`), shot.png)
        return [webp, avif]
    } finally {
        await rm(scratch, { recursive: true, force: true })
    }
}

// ---------------------------------------------------------------------------------------

/** Connects the Assistant to a model that always answers the same. */
async function giveAssistant(webOrigin: string, { storageState, identities }: Seeded) {
    const model = startDemoModel(() => identities.projectId)
    const api = await request.newContext({ baseURL: webOrigin, storageState })
    const settings = '/api/settings/assistant'
    const { connection } = await send<{ connection: { id: string } }>(
        api,
        'POST',
        `${settings}/connections`,
        {
            provider: 'openai-compatible',
            label: 'Your model',
            baseUrl: `${model.url}v1`,
            models: [{ id: 'your-model' }],
            defaultModel: 'your-model',
        }
    )
    const { limits } = (await (await api.get(settings)).json()) as { limits: object }
    await send(api, 'PUT', settings, {
        enabled: true,
        defaultConnectionId: connection.id,
        defaultModel: 'your-model',
        limits,
    })
    await api.dispose()
    return model
}

function option(name: string): string | undefined {
    const index = process.argv.indexOf(name)
    return index === -1 ? undefined : process.argv[index + 1]
}

async function main(): Promise<void> {
    const only = option('--only')
    const selected = (only === undefined ? viewNames : only.split(',')) as readonly View[]
    for (const name of selected) {
        if (!viewNames.includes(name)) {
            throw new Error(`Unknown view "${name}"; choose from ${viewNames.join(', ')}`)
        }
    }
    const targetDirectory = resolve(option('--out') ?? outputDirectory)
    await mkdir(targetDirectory, { recursive: true })
    const keepPng = option('--keep-png')
    if (keepPng !== undefined) await mkdir(keepPng, { recursive: true })

    const installation = await startInstallation()
    let model: ReturnType<typeof startDemoModel> | undefined
    const browser = await chromium.launch({
        args: ['--disable-gpu', '--num-raster-threads=1', '--font-render-hinting=none'],
    })
    try {
        const seeded = await seed(browser, installation.webOrigin)
        seedInboxComments(installation.databaseFile, FROZEN_NOW)
        // Automations need a model too: without one, the page asks for it.
        if (selected.includes('assistant') || selected.includes('automations'))
            model = await giveAssistant(installation.webOrigin, seeded)
        const written: string[] = []
        for (const theme of themes) {
            const context = await newContext(
                browser,
                installation.webOrigin,
                theme,
                seeded.storageState
            )
            for (const view of selected) {
                const shots = await takeView(context, seeded, view, theme)
                for (const shot of shots)
                    written.push(...(await encode(shot, targetDirectory, keepPng)))
            }
            await context.close()
        }
        console.log(`Wrote ${written.length} files:`)
        for (const file of written) console.log(`  ${file}`)
    } finally {
        await browser.close()
        await model?.stop(true)
        await installation.stop()
    }
}

if (import.meta.main) await main()
