import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { composerText, openAllChannels, replaceComposerText } from './support/post-editor'
import { authenticateAsAdmin } from './support/session'
// The viewer reads Europe/Berlin while the project below runs UTC, so scheduled
// times must carry their project zone label (PUB-05); with both UTC the label
// would correctly be omitted and the assertion would prove nothing.
test.use({ timezoneId: 'Europe/Berlin' })

test('keeps scheduled changes visible and saves drafts while editing', async ({
    page,
    browser,
}) => {
    test.setTimeout(90_000)
    const suffix = randomUUID().slice(0, 8)
    await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Launch communications', timeZone: 'UTC' },
    })
    expect(created.ok()).toBe(true)
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`
    const names = ['Product announcements', 'Community newsletter', 'Field notes']
    const channels = []
    for (const [index, name] of names.entries()) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: index === 0 ? webhookProfile : 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channels.push((await response.json()).channel.id)
    }
    const connection = await page.request.post(
        `${api}/channels/${channels[0]}/publisher/custom-http/connect`,
        {
            data: {
                endpointUrl: `http://127.0.0.1:${process.env.POSTDOT_E2E_RECEIVER_PORT}`,
                authentication: { kind: 'none' },
                secret: 'postdot-e2e-secret-0123456789abcdef',
            },
        }
    )
    expect(connection.ok(), await connection.text()).toBe(true)
    const text =
        'The autumn release opens on Monday. Join the launch briefing for a walkthrough of the new tools.'
    const at = Date.UTC(2028, 10, 22, 10)
    const postResponse = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: channels.map((channelId, index) => ({
                channelId,
                deliveryMode: 'manual',
                targetContent: index === 0 ? { body: text } : { body: text, media: [] },
                ...(index < 2 ? { scheduledAt: at + index * 3600_000 } : {}),
            })),
        },
    })
    expect(postResponse.ok()).toBe(true)
    const { post, publications } = await postResponse.json()
    const editor = async (index: number) =>
        (
            await (
                await page.request.get(`${api}/publications/${publications[index].id}/editor`)
            ).json()
        ).editor
    const url = `/dashboard/projects/${project.id}/posts/${post.id}`
    await page.goto(url)
    await expect(composerText(page)).toHaveText(text)
    // ADR-103 §1: the pending changes are saved with "Save changes", never "Apply".
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0)

    await page
        .getByRole('button', { name: 'Product announcements: When and how', exact: true })
        .click()
    await page.getByRole('button', { name: en.editor_deliver_at, exact: true }).click()
    const time = page
        .getByRole('dialog', { name: en.date_time_picker_date, exact: true })
        .getByRole('textbox', { name: en.date_time_picker_time, exact: true })
    await time.fill('11:45 am')
    await time.press('Enter')
    await expect.poll(async () => (await editor(0)).publication.scheduledAt).toBe(at + 105 * 60_000)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    const toast = page.locator('[data-slot="toast"]').filter({ hasText: /Scheduled for/ })
    await expect(toast).toContainText('· UTC')
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(async () => (await editor(0)).publication.scheduledAt).toBe(at)

    const draft = page.getByRole('button', { name: names[2], exact: true })
    await draft.click()
    const draftText = 'Field teams get an early preview on Friday.'
    await replaceComposerText(page, draftText)
    await expect.poll(async () => (await editor(2)).draft.content.body).toBe(draftText)
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0)

    // D2: a scheduled post that saves itself says so instead of saving in silence.
    // Its channel has its own text, so the post text is the only thing that changes
    // and no pending-changes bar is involved.
    const scheduledResponse = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [
                {
                    channelId: channels[1],
                    deliveryMode: 'manual',
                    targetContent: { body: 'Field notes go out by hand.', media: [] },
                    scheduledAt: at,
                },
            ],
        },
    })
    expect(scheduledResponse.ok()).toBe(true)
    const scheduled = await scheduledResponse.json()
    const scheduledPublicationId = scheduled.publications[0].id as string
    await page.goto(`/dashboard/projects/${project.id}/posts/${scheduled.post.id}`)
    await expect(composerText(page)).toHaveText(text)
    const editedText = 'A later paragraph lands with the same post text.'
    await openAllChannels(page)
    await replaceComposerText(page, editedText)
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0)
    await expect(
        page.locator('main p[role="status"]').filter({ hasText: en.editor_saved })
    ).toHaveCount(1)
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `${api}/publications/${scheduledPublicationId}/editor`
            )
            return (await response.json()).editor.post.sourceContent.body.text
        })
        .toBe(editedText)
    await page.goto(url)
    await expect(composerText(page)).toHaveText(text)

    await page.getByRole('button', { name: 'All channels', exact: true }).click()
    const pending =
        'Join us on Tuesday for the launch briefing and a live walkthrough. Bring your questions for the product team.'
    await replaceComposerText(page, pending)
    const bar = page
        .locator('[data-unsaved-changes-bar]')
        .filter({ has: page.getByText(/2 channels changed/i) })
    await expect(bar.getByRole('button', { name: 'Save changes', exact: true })).toBeInViewport()
    await expect(page.locator('[data-channel-pending]')).toHaveCount(2)
    expect((await editor(0)).draft.content.body).toBe(text)
    expect((await editor(0)).selectedTarget.content.body).toBe(text)

    await expect(toast).toHaveCount(0)
    await page
        .getByRole('button', { name: 'Product announcements: When and how', exact: true })
        .click()
    await page.getByRole('combobox', { name: 'Channel delivery', exact: true }).click()
    await page.getByRole('option', { name: 'Publish automatically', exact: true }).click()
    await expect.poll(async () => (await editor(0)).publication.deliveryMode).toBe('automatic')
    await expect.poll(async () => (await editor(0)).selectedTarget.deliveryMode).toBe('automatic')
    await page.keyboard.press('Escape')
    await expect(toast).toBeVisible()
    expect((await editor(0)).selectedTarget.content.body).toBe(text)
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(async () => (await editor(0)).publication.deliveryMode).toBe('manual')
    await expect.poll(async () => (await editor(0)).selectedTarget.deliveryMode).toBe('manual')
    await expect(toast).toHaveCount(0)

    // The unsaved-changes bar stays reachable on a phone viewport too.
    await page.setViewportSize({ width: 390, height: 820 })
    await expect(bar.getByRole('button', { name: 'Save changes', exact: true })).toBeInViewport()

    page.once('dialog', dialog => void dialog.accept())
    await page.reload()
    await expect(composerText(page)).toHaveText(pending)
    const restored = page.locator('[data-slot="toast"]').filter({ hasText: /restored/i })
    await expect(restored).toBeVisible()
    await expect(page.locator('[role="dialog"]:not([data-slot="toast"])')).toHaveCount(0)
    await restored.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(composerText(page)).toHaveText(text)
    await expect(bar).toHaveCount(0)

    await replaceComposerText(page, pending)
    await bar.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(async () => (await editor(0)).selectedTarget.content.body).toBe(pending)
    await expect.poll(async () => (await editor(1)).selectedTarget.content.body).toBe(pending)
    await expect(bar).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'See their version', exact: true })).toHaveCount(
        0
    )
    const colleague = await browser.newContext()
    try {
        const email = `sam-${suffix}@postdot.local`
        const invite = await page.request.post(`${api}/invitations`, {
            data: { email, role: 'editor' },
        })
        expect(invite.ok()).toBe(true)
        const { invitation } = await invite.json()
        const other = await colleague.newPage()
        await other.goto('/')
        expect(
            (
                await other.request.post('/api/auth/sign-up/email', {
                    data: { name: 'Sam Torres', email, password: 'colleague-password' },
                })
            ).ok()
        ).toBe(true)
        expect(
            (
                await other.request.post('/api/auth/organization/accept-invitation', {
                    data: { invitationId: invitation.id },
                    headers: { origin: new URL(other.url()).origin },
                })
            ).ok()
        ).toBe(true)
        await replaceComposerText(page, 'Local edits for the briefing')
        const before = await editor(0)
        const change = await other.request.patch(
            `${api}/publications/${publications[0].id}/draft`,
            {
                data: {
                    expectedRevision: before.draft.revision,
                    targetContent: { body: 'Sam updated this channel.' },
                },
            }
        )
        expect(change.ok()).toBe(true)
        await expect(page.getByRole('alert').filter({ hasText: /someone changed/i })).toBeVisible()
        await expect(composerText(page)).toHaveText('Local edits for the briefing')
        await page.getByRole('button', { name: 'See their version', exact: true }).click()
        await expect(composerText(page)).toHaveText(pending)
        await expect(
            page.getByRole('button', { name: 'Keep your changes', exact: true })
        ).toHaveCount(0)
    } finally {
        await colleague.close()
    }
})

const webhookProfile = {
    id: 'launch-webhook',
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
        revision: 'launch-webhook-v1',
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
        contractId: 'launch-webhook',
        revision: 'v1',
        mode: 'postdot_webhook',
    },
}
