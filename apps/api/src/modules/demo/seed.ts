/**
 * Starter content for an ephemeral demo workspace.
 *
 * Seeding drives the public API in-process with the demo session cookie, the
 * same calls `scripts/product-screenshots.ts` makes against a real browser.
 * That keeps the seed honest: it can only create what a signed-in workspace
 * owner can create, and it exercises the real routes on every demo signup.
 */

type HandleRequest = (request: Request) => Promise<Response>

export interface DemoSeedResult {
    readonly projectId: string
}

interface SeedPost {
    readonly title: string
    readonly text: string
    readonly channels: readonly string[]
    readonly mode: 'manual' | 'automatic'
    readonly status: 'published' | 'scheduled' | 'draft'
    readonly tags: readonly string[]
    /** Offset from `now` used for the scheduled instant. */
    readonly scheduledOffsetMs: number
}

const channelDefinitions = [
    {
        key: 'mastodon',
        name: 'Field Notes on Mastodon',
        profile: 'mastodon',
        endpoint: 'https://mastodon.example.test',
    },
    {
        key: 'linkedin',
        name: 'Field Notes on LinkedIn',
        profile: 'linkedin',
        endpoint: 'https://www.linkedin.example.test',
    },
    {
        key: 'bluesky',
        name: 'Field Notes on Bluesky',
        profile: 'bluesky',
        endpoint: 'https://bsky.example.test',
    },
    {
        key: 'telegram',
        name: 'Field Notes Dispatch',
        profile: 'telegram',
        endpoint: 'https://telegram.example.test',
    },
] as const

const tagNames = ['Newsletter', 'Behind the scenes', 'Announcement'] as const

const hour = 60 * 60 * 1_000
const day = 24 * hour

const demoPosts: readonly SeedPost[] = [
    {
        title: 'The spring issue is out',
        text: 'The spring issue of Field Notes is out: twelve dispatches from the salt marshes, a long read on tide tables and one very patient heron.',
        channels: ['mastodon', 'linkedin', 'bluesky'],
        mode: 'manual',
        status: 'published',
        tags: ['Newsletter', 'Announcement'],
        // Scheduled slightly ahead, then recorded as published by hand below:
        // the API rejects past schedule times.
        scheduledOffsetMs: 2 * hour,
    },
    {
        title: 'How a field report gets edited',
        text: 'Every report goes through three reads: facts, rhythm, then cuts. A short note on how our editors work.',
        channels: ['linkedin', 'telegram'],
        mode: 'manual',
        status: 'published',
        tags: ['Behind the scenes'],
        scheduledOffsetMs: 3 * hour,
    },
    {
        title: 'Reader mail, this month',
        text: 'Your replies to the spring issue, with our answers. Thank you to everyone who wrote about the lighthouse piece.',
        channels: ['mastodon', 'bluesky'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Newsletter'],
        scheduledOffsetMs: 1 * day,
    },
    {
        title: 'Notes from the tide gauge',
        text: 'Avery spent a morning with the volunteers who read the tide gauge by hand. The full story lands in the summer issue.',
        channels: ['mastodon', 'linkedin', 'telegram'],
        mode: 'automatic',
        status: 'scheduled',
        tags: ['Behind the scenes'],
        scheduledOffsetMs: 2 * day + 2 * hour,
    },
    {
        title: 'Draft: the heron returns',
        text: 'First pass at the heron story. Needs the closing section and a fact check on the marsh guide quotes.',
        channels: ['mastodon'],
        mode: 'manual',
        status: 'draft',
        tags: [],
        scheduledOffsetMs: 0,
    },
]

export async function seedDemoWorkspace(input: {
    readonly handle: HandleRequest
    readonly cookie: string
    readonly workspaceId: string
    readonly now: number
    /**
     * Runs right after the channels exist and before any post is created.
     * Automatic scheduling only queues a dispatch job when the channel has a
     * publisher connection, so the demo service seeds inert demo connections
     * here; dispatch itself is simulated locally and never uses them.
     */
    readonly afterChannels?: (info: {
        readonly projectId: string
        readonly channels: readonly {
            readonly key: string
            readonly channelId: string
            readonly endpoint: string
        }[]
    }) => Promise<void>
}): Promise<DemoSeedResult> {
    const call = async <T>(path: string, body?: unknown, method: string = 'POST'): Promise<T> =>
        callApi<T>(input.handle, input.cookie, path, body, method)
    const bestEffort = async (label: string, run: () => Promise<unknown>): Promise<void> => {
        try {
            await run()
        } catch (error) {
            console.warn(`[postdot-demo] seed step "${label}" skipped:`, error)
        }
    }

    const { project } = await call<{ project: { id: string } }>('/api/projects', {
        name: 'Field Notes Editorial',
        timeZone: 'UTC',
        workspaceId: input.workspaceId,
    })
    const projectId = project.id

    const [createdChannels, createdTags] = await Promise.all([
        Promise.all(
            channelDefinitions.map(async channel => {
                const { channel: created } = await call<{ channel: { id: string } }>(
                    `/api/projects/${projectId}/channels`,
                    { name: channel.name, profile: channel.profile }
                )
                return [channel.key, created.id] as const
            })
        ),
        Promise.all(
            tagNames.map(async name => {
                const { tag } = await call<{ tag: { id: string } }>(
                    `/api/projects/${projectId}/tags`,
                    { name }
                )
                return [name, tag.id] as const
            })
        ),
    ])
    const channelIds = new Map<string, string>(createdChannels)
    const tagIds = new Map<string, string>(createdTags)

    await input.afterChannels?.({
        projectId,
        channels: channelDefinitions.map(channel => ({
            key: channel.key,
            channelId: channelIds.get(channel.key)!,
            endpoint: channel.endpoint,
        })),
    })

    await Promise.all([
        ...demoPosts.map(async (post, postIndex) => {
            const first = input.now + post.scheduledOffsetMs
            const created = await call<{ publications: { id: string; channelId: string }[] }>(
                `/api/projects/${projectId}/posts`,
                {
                    title: post.title,
                    sourceContent: {
                        body: { format: 'plain_text', text: post.text },
                        media: [],
                    },
                    publications: post.channels.map((key, index) => ({
                        channelId: channelIds.get(key),
                        deliveryMode: post.mode,
                        scheduledAt: post.status === 'draft' ? null : first + index * 10 * 60_000,
                    })),
                }
            )
            await Promise.all(
                created.publications.flatMap((publication, publicationIndex) => {
                    const tasks: Promise<unknown>[] = []
                    if (post.status === 'published') {
                        const channelKey =
                            post.channels[publicationIndex] ?? `channel-${publicationIndex}`
                        // Recorded by hand: a manual publication never reaches a platform.
                        tasks.push(
                            call(
                                `/api/projects/${projectId}/publications/${publication.id}/publish`,
                                {
                                    externalUrl: `https://example.test/field-notes/demo-post-${postIndex + 1}-${channelKey}`,
                                }
                            )
                        )
                    }
                    if (post.tags.length > 0) {
                        tasks.push(
                            call(
                                `/api/projects/${projectId}/publications/${publication.id}/tags`,
                                { tagIds: post.tags.map(name => tagIds.get(name)) },
                                'PUT'
                            )
                        )
                    }
                    return tasks
                })
            )
        }),
        bestEffort('marketing campaign', async () => {
            await call(`/api/projects/${projectId}/marketing`, { enabled: true }, 'PATCH')
            await call(`/api/projects/${projectId}/campaigns`, {
                name: 'Spring issue launch',
                startsAt: input.now - day,
                endsAt: input.now + 20 * day,
            })
        }),
        bestEffort('sample automation', async () => {
            await call(`/api/projects/${projectId}/automations`, {
                name: 'Weekly digest outline',
                instructions:
                    'Draft an outline for the weekly digest from recent published posts. Do not publish anything.',
                triggerKind: 'schedule',
                schedule: { daysOfWeek: [1], hour: 9, minute: 0, timeZone: 'UTC' },
                allowedActions: ['draft'],
            })
        }),
    ])

    return { projectId }
}

async function callApi<T>(
    handle: HandleRequest,
    cookie: string,
    path: string,
    body: unknown,
    method: string
): Promise<T> {
    const request = new Request(`http://demo.postdot.invalid${path}`, {
        method: body === undefined ? 'GET' : method,
        headers: {
            cookie,
            origin: 'http://demo.postdot.invalid',
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const response = await handle(request)
    const payload = (await response.json().catch(() => null)) as unknown
    if (!response.ok) {
        throw new Error(
            `Demo seed ${request.method} ${path} answered ${response.status}: ${JSON.stringify(payload)?.slice(0, 400) ?? ''}`
        )
    }
    return payload as T
}
