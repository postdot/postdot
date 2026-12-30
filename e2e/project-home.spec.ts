import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

const HOUR = 3_600_000

async function createPost(
    page: Page,
    projectId: string,
    channelId: string,
    title: string,
    scheduledAt: number | null
) {
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title,
            sourceContent: { body: { format: 'plain_text', text: title }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual', scheduledAt }],
        },
    })
    expect(created.status()).toBe(201)
}

async function createChannel(page: Page, projectId: string) {
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Notice board ${randomUUID().slice(0, 8)}` },
    })
    expect(response.status()).toBe(201)
    return ((await response.json()) as { channel: { id: string } }).channel.id
}

test('the overview says what waits, what goes out next, and what is unfinished', async ({
    page,
}) => {
    const { projectId } = await createAuthenticatedProject(page)
    const channelId = await createChannel(page, projectId)

    // Everything in the project waits for a hand: the page must not read as quiet.
    await createPost(page, projectId, channelId, 'Hand this out', Date.now() + 1_500)
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${projectId}/publications/due`)
            return ((await due.json()) as { publications: unknown[] }).publications.length
        })
        .toBe(1)
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const waiting = page.getByRole('region', { name: en.home_attention_title, exact: true })
    await expect(waiting.getByRole('link', { name: /Hand this out/ })).toBeVisible()
    await expect(waiting.getByText(en.home_attention_empty)).toHaveCount(0)

    await createPost(page, projectId, channelId, 'Second in line', Date.now() + 30 * HOUR)
    await createPost(page, projectId, channelId, 'First in line', Date.now() + 5 * HOUR)
    await createPost(page, projectId, channelId, 'Half written', null)
    await page.reload()
    const next = page.getByRole('region', { name: en.home_next_title, exact: true })
    await expect(next.getByRole('link')).toHaveText([/First in line/, /Second in line/])
    await page
        .getByRole('region', { name: en.queue_drafts, exact: true })
        .getByRole('link', { name: /Half written/ })
        .click()
    await expect(page).toHaveURL(/\/posts\/[^/]+$/)
})

test('the plan reopens in the view it was left in, and old overview dates still open', async ({
    page,
}) => {
    const { projectId } = await createAuthenticatedProject(page)
    const channelId = await createChannel(page, projectId)
    await createPost(page, projectId, channelId, 'On the plan', Date.now() + 5 * HOUR)

    await page.goto(`/dashboard/projects/${projectId}/overview?date=2026-10-01&view=week`)
    await expect(page).toHaveURL(/\/calendar\?(?=.*date=2026-10-01)(?=.*view=week)/)

    const views = page.getByRole('navigation', { name: en.planning_title, exact: true })
    await views.getByRole('link', { name: en.planning_list_label, exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await page.getByRole('link', { name: en.nav_overview, exact: true }).click()
    await expect(page).toHaveURL(/\/overview$/)
    await page.getByRole('link', { name: en.planning_title, exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
})

test('the overview goes on when the first post arrives while it is open', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    const channelId = await createChannel(page, projectId)
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await expect(page.getByRole('heading', { level: 1, name: en.overview_title })).toBeVisible()
    const next = page.getByRole('region', { name: en.home_next_title, exact: true })
    await expect(next).toHaveCount(0)

    // Somebody else, or the Assistant, writes it: this page only hears about it.
    await createPost(page, projectId, channelId, 'The very first', Date.now() + 5 * HOUR)
    await expect(next.getByRole('link', { name: /The very first/ })).toBeVisible()
})
