import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { expect, test } from '@playwright/test'

import { openAllChannels, replaceComposerText } from '../support/post-editor'

/**
 * Page anatomy of a post and a publication, the two surfaces opened when something went
 * wrong (audit D1-D9). A collector, not a gate: it runs only with
 * `POSTDOT_EXPERIENCE_AUDIT=true` and renders the states the audit repair names at 1440 and
 * 390 px, in light and dark, beside the pending-changes bar.
 */
const outputDirectory = join(process.cwd(), 'test-results', 'detail-anatomy-audit')

const manualProfile = 'manual-message'
const webhookProfile = {
    id: 'detail-anatomy-webhook',
    version: 1,
    origin: 'custom',
    contentSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'detail-anatomy-webhook-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 4000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'declarative_http',
        contractId: 'detail-anatomy-webhook',
        revision: 'v1',
        mode: 'postdot_webhook',
    },
}

type Post = { post: { id: string }; publications: { id: string }[] }

test('renders the post and publication page states', async ({ page, browser }) => {
    test.setTimeout(300_000)
    await mkdir(outputDirectory, { recursive: true })

    const suffix = Date.now().toString(36).slice(-5)
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Morgan Ellis',
            email: `detail-anatomy-${suffix}@example.test`,
            password: 'detail-anatomy-password',
        },
    })
    const workspace = await page.request.post('/api/workspaces', {
        data: { name: 'Field Notes' },
    })
    expect(workspace.status()).toBe(201)
    const workspaceId = ((await workspace.json()) as { workspace: { id: string } }).workspace.id
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: 'Publication desk', workspaceId, timeZone: 'Europe/Paris' },
    })
    expect(projectResponse.status()).toBe(201)
    const project = ((await projectResponse.json()) as { project: { id: string } }).project
    const api = `/api/projects/${project.id}`

    const channelIds: string[] = []
    for (const name of ['Mastodon', 'LinkedIn', 'Bluesky', 'Community']) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name: `Field Notes ${name}`, profile: manualProfile },
        })
        expect(response.status()).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }
    const automaticChannel = await page.request.post(`${api}/channels`, {
        data: { name: 'Field Notes Community', profile: webhookProfile },
    })
    expect(automaticChannel.status()).toBe(201)
    const automaticChannelId = ((await automaticChannel.json()) as { channel: { id: string } })
        .channel.id
    const connection = await page.request.post(
        `${api}/channels/${automaticChannelId}/publisher/custom-http/connect`,
        {
            data: {
                endpointUrl: `http://127.0.0.1:${process.env.POSTDOT_E2E_RECEIVER_PORT}`,
                authentication: { kind: 'none' },
                secret: 'postdot-e2e-secret-0123456789abcdef',
            },
        }
    )
    expect(connection.ok(), await connection.text()).toBe(true)

    const at = Date.UTC(2035, 2, 16, 10, 30)
    async function createPost(
        title: string | undefined,
        text: string,
        publications: {
            channelId: string
            deliveryMode: 'manual' | 'automatic'
            scheduledAt?: number
        }[]
    ): Promise<Post> {
        const response = await page.request.post(`${api}/posts`, {
            data: {
                ...(title === undefined ? {} : { title }),
                sourceContent: { body: { format: 'plain_text', text }, media: [] },
                publications: publications.map(item => ({
                    ...item,
                    // The webhook profile takes one text field; the built-in manual one
                    // also declares media.
                    targetContent:
                        item.channelId === automaticChannelId
                            ? { body: text }
                            : { body: text, media: [] },
                })),
            },
        })
        expect(response.ok(), await response.text()).toBe(true)
        return (await response.json()) as Post
    }

    const fannedOut = await createPost(
        'The spring issue is out',
        'The spring issue of Field Notes is out: twelve dispatches from the salt marshes, a long read on tide tables and one very patient heron.',
        [
            { channelId: channelIds[0]!, deliveryMode: 'manual', scheduledAt: at },
            { channelId: channelIds[1]!, deliveryMode: 'manual', scheduledAt: at + 900_000 },
            { channelId: channelIds[2]!, deliveryMode: 'manual', scheduledAt: at + 1_800_000 },
            {
                channelId: automaticChannelId,
                deliveryMode: 'automatic',
                scheduledAt: at + 2_700_000,
            },
        ]
    )
    const single = await createPost(
        'Reader mail, February',
        'Your replies to the winter issue, with our answers. Thank you to everyone who wrote about the lighthouse piece.',
        [{ channelId: channelIds[0]!, deliveryMode: 'manual', scheduledAt: at + 86_400_000 }]
    )
    const untitled = await createPost(
        undefined,
        'A morning with the volunteers who read the tide gauge by hand, told in eight photographs and one very cold hour.',
        [
            {
                channelId: automaticChannelId,
                deliveryMode: 'automatic',
                scheduledAt: at + 3 * 86_400_000,
            },
        ]
    )
    const manual = await createPost(
        'Our spring catalogue is live',
        'The spring catalogue is live. Twelve pieces, three sizes each, all cut and sewn in the same workshop as the first collection.',
        [{ channelId: channelIds[0]!, deliveryMode: 'manual', scheduledAt: at - 86_400_000 }]
    )
    const published = await page.request.post(
        `${api}/publications/${manual.publications[0]!.id}/publish`,
        { data: { externalUrl: 'https://social.example/@fieldnotes/spring' } }
    )
    expect(published.ok(), await published.text()).toBe(true)
    const failing = await createPost(
        'A morning at the tide gauge',
        'Avery spent a morning with the volunteers who read the tide gauge by hand. The full story is in the spring issue.',
        [
            {
                channelId: automaticChannelId,
                deliveryMode: 'automatic',
                scheduledAt: at + 4 * 86_400_000,
            },
        ]
    )
    const failingEditorPath = `${api}/publications/${failing.publications[0]!.id}/editor`
    const baseline = await (await page.request.get(failingEditorPath)).json()
    await page.route(`**${failingEditorPath}`, route =>
        route.fulfill({
            json: {
                ...baseline,
                editor: {
                    ...baseline.editor,
                    publication: {
                        ...baseline.editor.publication,
                        state: 'failed',
                        errorMessage:
                            'Community refused the post: the connected account no longer has permission to publish there.',
                    },
                },
            },
        })
    )

    const states = [
        ['post-four-channels', `/dashboard/projects/${project.id}/posts/${fannedOut.post.id}`],
        [
            'publication-scheduled',
            `/dashboard/projects/${project.id}/publications/${single.publications[0]!.id}`,
        ],
        [
            'publication-untitled',
            `/dashboard/projects/${project.id}/publications/${untitled.publications[0]!.id}`,
        ],
        [
            'publication-manual-published',
            `/dashboard/projects/${project.id}/publications/${manual.publications[0]!.id}`,
        ],
        [
            'publication-failed',
            `/dashboard/projects/${project.id}/publications/${failing.publications[0]!.id}`,
        ],
    ] as const

    const storageState = await page.context().storageState()
    for (const theme of ['light', 'dark'] as const) {
        for (const width of [1440, 390] as const) {
            // A context per theme keeps the two sets honest: an init script cannot be
            // removed once added.
            const context = await browser.newContext({
                storageState,
                viewport: { width, height: width === 390 ? 844 : 900 },
            })
            await context.addInitScript(
                ({ locale, value }: { locale: string; value: string }) => {
                    localStorage.setItem('PARAGLIDE_LOCALE', locale)
                    localStorage.setItem('postdot-theme', value)
                },
                { locale: 'en', value: theme }
            )
            const themed = await context.newPage()
            for (const [label, path] of states) {
                await themed.goto(path)
                await expect(themed.locator('[data-page-header]')).toBeVisible()
                await themed.waitForTimeout(400)
                await themed.screenshot({
                    path: join(outputDirectory, `${label}-${width}-${theme}.png`),
                    animations: 'disabled',
                })
            }
            await context.close()
        }
    }
    // The pending-changes bar and the unexplained-dot fix (audit D2, D5).
    const lightContext = await browser.newContext({
        storageState,
        viewport: { width: 1440, height: 900 },
    })
    await lightContext.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'light')
    })
    const lightPage = await lightContext.newPage()
    await lightPage.goto(`/dashboard/projects/${project.id}/posts/${fannedOut.post.id}`)
    await openAllChannels(lightPage)
    await replaceComposerText(
        lightPage,
        'The spring issue of Field Notes is out today, with a long read on tide tables and one very patient heron.'
    )
    const bar = lightPage.locator('[data-unsaved-changes-bar]')
    await expect(bar).toBeVisible()
    await expect(lightPage.locator('[data-channel-pending]').first()).toBeVisible()
    await lightPage.screenshot({
        path: join(outputDirectory, 'post-pending-changes-1440-light.png'),
        animations: 'disabled',
    })
    await lightPage.locator('[data-channel-pending]').first().hover()
    await expect(lightPage.locator('[data-slot="tooltip-content"][data-open]')).toHaveText(
        'Not saved yet'
    )
    await lightPage.waitForTimeout(300)
    await lightPage.screenshot({
        path: join(outputDirectory, 'post-pending-changes-hover-1440-light.png'),
        animations: 'disabled',
    })
    await lightPage.setViewportSize({ width: 390, height: 844 })
    await lightPage.screenshot({
        path: join(outputDirectory, 'post-pending-changes-390-light.png'),
        animations: 'disabled',
    })
    await bar.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(bar).toHaveCount(0)

    await lightContext.close()
    await page.unroute(`**${failingEditorPath}`)
})
