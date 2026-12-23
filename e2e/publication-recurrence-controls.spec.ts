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

    await panel.getByRole('switch', { name: 'Repeat automatically' }).click()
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
    await expect(panel.getByText(/While paused, nothing is scheduled/)).toBeVisible()
    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeDisabled()
    expect(await storedRecurrence(page, projectId, postId, publicationId)).toMatchObject({
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
        paused: true,
    })

    // A saved paused scheduled occurrence keeps repetition on: the repeat
    // switch locks with a resume-or-cancel note, and the pause switch stays
    // free so the resume itself can be saved.
    await expect(panel.getByRole('switch', { name: 'Repeat automatically' })).toBeDisabled()
    await expect(panel.getByText(/This post is already scheduled/)).toBeVisible()
    await panel.getByRole('switch', { name: 'Paused' }).click()
    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeDisabled()
    expect(await storedRecurrence(page, projectId, postId, publicationId)).toMatchObject({
        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
        paused: false,
    })
    // After the resume saves, repetition can be switched off again.
    await expect(panel.getByRole('switch', { name: 'Repeat automatically' })).toBeEnabled()
})

test('a change made while a save comes back is kept', async ({ page }) => {
    const { projectId, channelId } = await setupDesk(page)
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Weekly hello' }, media: [] },
            publications: [
                { channelId, deliveryMode: 'manual', scheduledAt: Date.now() + 2 * DAY },
            ],
        },
    })
    const { publications } = (await created.json()) as {
        publications: { id: string; postId: string }[]
    }
    const { id, postId } = publications[0]!
    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await page.getByRole('button', { name: 'First hand', exact: true }).click()
    const panel = page.locator(`[data-publication-recurrence="${id}"]`)
    await panel.getByRole('switch', { name: 'Repeat automatically' }).click()

    // The save is done, but what it changed takes a moment to be read again.
    let release = () => {}
    const held = new Promise<void>(resolve => (release = resolve))
    await page.route(`**/api/projects/${projectId}/publications/${id}/editor**`, async route => {
        await held
        await route.continue()
    })
    const saved = page.waitForResponse(`**/publications/${id}/recurrence`)
    await panel.getByRole('button', { name: 'Save repetition' }).click()
    await saved
    await panel.getByRole('switch', { name: 'Paused' }).click()
    const paused = panel.getByText(/While paused, nothing is scheduled/)
    await expect(paused).toBeVisible()
    const read = page.waitForResponse(`**/publications/${id}/editor**`)
    release()
    await read
    // Saved again means the panel compares with what the server now holds.
    await expect(panel.getByRole('button', { name: 'Save repetition' })).toBeEnabled()
    await page.waitForTimeout(500)
    await expect(paused).toBeVisible()
})

test('a refused rename keeps the name that was typed', async ({ page }) => {
    const { projectId } = await setupDesk(page)
    await page.route('**/api/projects/*/channels/*', route =>
        route.request().method() === 'PATCH'
            ? route.fulfill({
                  status: 500,
                  json: { error: { code: 'internal_error', message: 'No' } },
              })
            : route.continue()
    )
    await page.goto(`/dashboard/channels?projectId=${projectId}`)
    await page
        .getByRole('button', { name: /First hand/ })
        .last()
        .click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    await dialog.getByRole('textbox').first().fill('Harbour radio')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByRole('textbox').first()).toHaveValue('Harbour radio')
})
