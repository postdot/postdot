import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

const DAY = 24 * 60 * 60 * 1000

test.use({ timezoneId: 'UTC' })

async function setupDesk(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Bulk editor',
            email: `bulk-edit-${suffix}@example.test`,
            password: 'bulk-edit-password',
        },
    })
    expect(signUp.status()).toBe(200)
    const signUpBody = (await signUp.json()) as { user?: { id: string } }
    const userId = signUpBody.user?.id ?? ''
    const created = await page.request.post('/api/projects', { data: { name: 'Bulk desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelIds: string[] = []
    for (const name of ['First hand', 'Second hand']) {
        const response = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }
    return { projectId: project.id, channelIds, userId }
}

async function createScheduledPost(
    page: Page,
    projectId: string,
    channelId: string,
    scheduledAt: number,
    text: string
) {
    const response = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as {
        post: { id: string }
        publications: { id: string }[]
    }
    return { postId: body.post.id, publicationId: body.publications[0]!.id }
}

async function publicationTagIds(page: Page, projectId: string, publicationId: string) {
    const response = await page.request.get(
        `/api/projects/${projectId}/publications/${publicationId}/tags`
    )
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as { tags: { id: string }[] }
    return body.tags.map(tag => tag.id)
}

// The diff names the change before it applies, a published post is named as
// unable to take it, and the composer's autosaved draft riding in the same
// selection is neither edited nor dropped.
test('bulk edit shows its diff, refuses the published post, and keeps the composer draft', async ({
    page,
}) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1280, height: 1000 })
    const { projectId, channelIds, userId } = await setupDesk(page)
    const [firstChannel, secondChannel] = channelIds as [string, string]

    const tagResponse = await page.request.post(`/api/projects/${projectId}/tags`, {
        data: { name: 'Launch' },
    })
    expect(tagResponse.status()).toBe(201)
    const tag = ((await tagResponse.json()) as { tag: { id: string } }).tag

    const at = Date.now() + 2 * DAY
    const eligible = await createScheduledPost(page, projectId, firstChannel, at, 'Campaign post')
    const published = await createScheduledPost(
        page,
        projectId,
        firstChannel,
        at,
        'Already published'
    )
    const publishResponse = await page.request.post(
        `/api/projects/${projectId}/publications/${published.publicationId}/publish`,
        { data: {} }
    )
    expect(publishResponse.ok()).toBe(true)

    // The author's unfinished composer draft, saved on the server.
    const draftResponse = await page.request.put(
        `/api/projects/${projectId}/publication-composer-draft`,
        {
            data: {
                expectedUserId: userId,
                expectedRevision: 0,
                content: {
                    postTitle: '',
                    postContent: 'Unsaved campaign idea',
                    sourceMedia: [],
                    publicationTargets: [
                        {
                            id: firstChannel,
                            channelId: firstChannel,
                            content: 'Unsaved campaign idea',
                            deliveryMode: 'manual',
                            scheduledAt: '',
                        },
                    ],
                    publicationTagIds: [],
                    defaultDeliveryMode: 'manual',
                    defaultScheduledAt: '',
                    customizedTargetIds: [],
                    customizedContentTargetIds: [],
                    activePublicationTabId: firstChannel,
                },
            },
        }
    )
    expect(draftResponse.ok()).toBe(true)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const groupOf = (postId: string) => page.locator(`[data-queue-post-group="${postId}"]`)
    await expect(groupOf(eligible.postId)).toBeVisible()
    await expect(groupOf(published.postId)).toBeVisible()
    await groupOf(eligible.postId).locator('[data-publication-selection-toggle="true"]').click()
    await groupOf(published.postId).locator('[data-publication-selection-toggle="true"]').click()
    // The draft row joins the selection by its own toggle.
    await page
        .locator('[data-queue-row="composer-draft"] [data-publication-selection-toggle="true"]')
        .click()

    await page
        .locator('[data-bulk-action-bar="true"]')
        .getByRole('button', { name: 'Edit…' })
        .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-bulk-edit-refused-preview="true"]')).toContainText(
        'Already published'
    )
    await expect(page.locator('[data-bulk-edit-refused-preview="true"]')).toContainText(
        'already published'
    )

    await page.locator(`[data-bulk-edit-choice="add-tag:${tag.id}"]`).click()
    await page.locator(`[data-bulk-edit-choice="add-channel:${secondChannel}"]`).click()
    await expect(page.locator('[data-bulk-edit-diff="true"]')).toContainText('+tag Launch')
    await expect(page.locator('[data-bulk-edit-diff="true"]')).toContainText('+Second hand')

    page.on('request', request => {
        if (request.url().includes('/publications/bulk-edit')) {
            expect(request.method()).toBe('PATCH')
        }
    })
    await page.locator('[data-bulk-edit-apply="true"]').click()
    await expect(page.locator('[data-bulk-action-bar="true"]')).toHaveCount(0)

    // Applied to the eligible post: the tag landed, the channel was added.
    expect(await publicationTagIds(page, projectId, eligible.publicationId)).toEqual([tag.id])
    const list = await page.request.get(
        `/api/projects/${projectId}/publications?postId=${eligible.postId}&limit=100`
    )
    expect(list.ok()).toBe(true)
    const { publications } = (await list.json()) as {
        publications: { channelId: string; state: string }[]
    }
    expect(
        publications
            .filter(item => item.state !== 'cancelled')
            .map(item => item.channelId)
            .sort()
    ).toEqual([firstChannel, secondChannel].sort())
    // The published post took no part of the change.
    expect(await publicationTagIds(page, projectId, published.publicationId)).toEqual([])

    // The composer draft survived the bulk action untouched.
    const draftAfter = await page.request.get(
        `/api/projects/${projectId}/publication-composer-draft?expectedUserId=${userId}`
    )
    expect(draftAfter.ok()).toBe(true)
    const draftBody = (await draftAfter.json()) as {
        draft: { content: { postContent: string } } | null
    }
    expect(draftBody.draft?.content.postContent).toBe('Unsaved campaign idea')
})
