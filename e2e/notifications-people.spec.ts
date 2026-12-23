import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject, signUpAndAcceptInvitation } from './support/session'

// The database refused these notices, and every later one of the project waited behind them.
test('an assignment and a mention reach the person, and so does what follows', async ({
    page,
    browser,
}) => {
    test.setTimeout(60_000)
    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        freshWorkspaceName: `People ${suffix}`,
        name: `People ${suffix}`,
    })
    const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        user: { id: string }
    }
    const channel = (await (
        await page.request.post(`/api/projects/${projectId}/channels`, { data: { name: 'Hand' } })
    ).json()) as { channel: { id: string } }
    const createPost = async (title: string, scheduledAt?: number) => {
        const response = await page.request.post(`/api/projects/${projectId}/posts`, {
            data: {
                title,
                sourceContent: {
                    headline: title,
                    body: { format: 'plain_text', text: 'Body' },
                    media: [],
                },
                publications: [
                    { channelId: channel.channel.id, deliveryMode: 'manual', scheduledAt },
                ],
            },
        })
        expect(response.status()).toBe(201)
        return ((await response.json()) as { post: { id: string } }).post.id
    }
    const postId = await createPost('Harbour photographs')

    const email = `colleague-${suffix}@example.test`
    const invitation = await page.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role: 'editor' },
    })
    const invited = (await invitation.json()) as { invitation: { id: string } }
    const colleagueContext = await browser.newContext()
    const colleague = await colleagueContext.newPage()
    try {
        await signUpAndAcceptInvitation(colleague, invited.invitation.id, {
            email,
            name: 'Camille Roux',
            password: 'colleague-password-1',
        })
        await page.goto(`/dashboard/projects/${projectId}/queue`)
        const assigned = await colleague.request.put(
            `/api/projects/${projectId}/posts/${postId}/assignee`,
            { data: { assigneeUserId: session.user.id } }
        )
        expect(assigned.status()).toBe(200)
        const comment = await colleague.request.post(
            `/api/projects/${projectId}/posts/${postId}/comments`,
            { data: { body: 'Can you look?', mentionUserIds: [session.user.id] } }
        )
        expect(comment.status()).toBe(201)
        // Something ordinary afterwards: a manual post whose time comes.
        await createPost('Tide tables', Date.now() + 1_500)

        const bell = page.getByRole('button', {
            name: en.notifications_open_unread.replace('{count}', '3'),
        })
        await expect(bell).toBeVisible({ timeout: 20_000 })
        await bell.click()
        const inbox = page.getByRole('dialog', { name: en.notifications_title })
        await expect(inbox.getByText('Harbour photographs').first()).toBeVisible()
        await expect(inbox.getByText('Tide tables').first()).toBeVisible()
        // Each says what happened and leads to the post; nothing here was published.
        for (const sentence of [
            en.personal_notifications_event_post_assigned_label,
            en.personal_notifications_event_post_comment_mention,
        ])
            await expect(inbox.getByText(sentence, { exact: true })).toBeVisible()
        await expect(inbox.getByText(/^Published/)).toHaveCount(0)
        await expect(
            inbox.getByRole('link', {
                name: en.notifications_open_subject.replace('{title}', 'Harbour photographs'),
            })
        ).toHaveCount(2)
        await inbox.screenshot({ path: test.info().outputPath('inbox.png') })
    } finally {
        await colleagueContext.close()
    }
})
