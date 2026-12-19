import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

const DAY = 24 * 60 * 60 * 1000

async function setupDesk(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Recurrence controller',
                    email: `recurrence-${suffix}@example.test`,
                    password: 'recurrence-controller-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Recurrence desk' },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'First hand' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    return { projectId: project.id, channelId: channel.id }
}

async function storedRecurrence(
    page: Page,
    projectId: string,
    postId: string,
    publicationId: string
) {
    const response = await page.request.get(
        `/api/projects/${projectId}/publications?postId=${postId}&limit=5`
    )
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as {
        publications: {
            id: string
            recurrence?: {
                cadence: { kind: string; weekday?: number; time?: string; intervalDays?: number }
                paused: boolean
                maxRuns: number | null
                endsAt: number | null
            } | null
        }[]
    }
    return body.publications.find(item => item.id === publicationId)?.recurrence ?? null
}

// Enabling a weekly cadence previews the next three Mondays, and pausing is
// saved on the stored recurrence without dropping the slot.
test('weekly cadence previews next repeats and pause persists', async ({ page }) => {
    test.setTimeout(60_000)
    const { projectId, channelId } = await setupDesk(page)
    const scheduledAt = Date.now() + 2 * DAY
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: 'Weekly hello' },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(created.ok()).toBe(true)
    const body = (await created.json()) as {
        publications: { id: string; postId: string }[]
    }
    const publicationId = body.publications[0]!.id
    const postId = body.publications[0]!.postId

    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'First hand', exact: true }).click()
    const panel = page.locator(`[data-publication-recurrence="${publicationId}"]`)
    await expect(panel).toBeVisible()

    await panel.getByRole('switch', { name: 'Repeat automatically (Evergreen)' }).click()
    await panel.getByRole('combobox', { name: 'Repeats' }).click()
    await page.getByRole('option', { name: 'Weekly on a weekday' }).click()
    // The weekday and time defaults (Monday 09:00) already preview three dates.
    await expect(panel.getByText(/Next repeats/)).toBeVisible()

    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeDisabled()
    expect(await storedRecurrence(page, projectId, postId, publicationId)).toMatchObject({
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
        paused: false,
    })

    await panel.getByRole('switch', { name: 'Paused' }).click()
    await expect(panel.getByText(/While paused this post is not due/)).toBeVisible()
    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeDisabled()
    expect(await storedRecurrence(page, projectId, postId, publicationId)).toMatchObject({
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
        paused: true,
    })

    // A saved paused scheduled occurrence keeps repetition on: the repeat
    // switch locks with a resume-or-cancel note, and the pause switch stays
    // free so the resume itself can be saved.
    await expect(
        panel.getByRole('switch', { name: 'Repeat automatically (Evergreen)' })
    ).toBeDisabled()
    await expect(panel.getByText(/Resume this post to turn repetition off/)).toBeVisible()
    await panel.getByRole('switch', { name: 'Paused' }).click()
    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeDisabled()
    expect(await storedRecurrence(page, projectId, postId, publicationId)).toMatchObject({
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
        paused: false,
    })
    // After the resume saves, repetition can be switched off again.
    await expect(
        panel.getByRole('switch', { name: 'Repeat automatically (Evergreen)' })
    ).toBeEnabled()
})
