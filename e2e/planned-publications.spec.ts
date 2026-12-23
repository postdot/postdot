import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

// 0.8 candidate 4: a post can be given a date without being a commitment.
// Planned posts are visible in the queue and calendar, publish nothing, and
// become Scheduled only when somebody confirms them. Empty queue slots draw
// as quiet placeholders in the Day and Week grids (candidate 1).
test.use({ timezoneId: 'UTC' })

async function setup(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Planner operator',
                    email: `planned-${suffix}@example.test`,
                    password: 'planned-browser-password-123',
                },
            })
        ).status()
    ).toBe(200)
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Planned ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: `Newsroom ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as {
        channel: { id: string; name: string }
    }
    await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), 'en')
    return { project, channel }
}

test('plans a post from the composer, finds it in the Planned tab, and confirms it', async ({
    page,
}) => {
    test.setTimeout(180_000)
    const { project, channel } = await setup(page)

    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await expect(page.getByRole('button', { name: channel.name, exact: true })).toBeVisible()
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill('Planned launch post')
    await page.getByRole('button', { name: en.composer_more_actions_label, exact: true }).click()
    await page
        .getByRole('menuitem', { name: new RegExp(`^${en.publication_new_plan_button}`) })
        .click()
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${project.id}/publications?channelId=${channel.id}&limit=100`
            )
            const body = (await response.json()) as {
                publications: { id: string; state: string; scheduledAt: number | null }[]
            }
            return body.publications[0]?.state ?? null
        })
        .toBe('planned')

    // The queue keeps Planned as its own tab, under its one state word.
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await page.getByRole('tab', { name: new RegExp(en.queue_planned_tab) }).click()
    await expect(page.getByText('Planned launch post')).toBeVisible()
    await page.getByText('Planned launch post').click()

    // Confirming from the publication's schedule settings schedules it.
    await page
        .getByRole('button', {
            name: `${channel.name}: ${en.publication_new_schedule_settings}`,
            exact: true,
        })
        .click()
    await page.getByRole('button', { name: en.publication_confirm_schedule, exact: true }).click()
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${project.id}/publications?channelId=${channel.id}&limit=100`
            )
            const body = (await response.json()) as {
                publications: { state: string; scheduledAt: number | null }[]
            }
            const publication = body.publications[0]
            return publication === undefined
                ? null
                : `${publication.state}:${publication.scheduledAt !== null}`
        })
        .toBe('scheduled:true')
})

test('draws the next empty Monday slot in the Week view and composes into it', async ({ page }) => {
    test.setTimeout(180_000)
    const { project, channel } = await setup(page)
    const rulesResponse = await page.request.put(
        `/api/projects/${project.id}/channels/${channel.id}/cadence`,
        {
            data: {
                expectedRevision: 0,
                timeZone: 'UTC',
                dailyMax: null,
                weeklyMax: null,
                minimumIntervalMs: null,
                slots: [{ weekday: 1, minuteOfDay: 540 }],
            },
        }
    )
    expect(rulesResponse.status()).toBe(200)

    // The Monday of next week, so the slot is still in the future.
    const now = new Date()
    const daysUntilMonday = ((8 - now.getUTCDay()) % 7) + 7
    const nextMonday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday)
    )
    const dateKey = nextMonday.toISOString().slice(0, 10)
    await page.goto(`/dashboard/projects/${project.id}/calendar?view=week&date=${dateKey}`)
    const slot = page.getByRole('button', {
        name: new RegExp(`Compose at .* on ${channel.name}`),
    })
    await expect(slot).toBeVisible()
    await slot.click()

    // The composer opens on that date and time, ready to write into the slot.
    await expect(page).toHaveURL(/publications\/new\?date=/)
    await expect(
        page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
    ).toBeVisible()
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill('Slot week post')
    await page.getByRole('button', { name: en.publication_new_schedule_manual }).click()
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${project.id}/publications?channelId=${channel.id}&limit=100`
            )
            const body = (await response.json()) as {
                publications: { scheduledAt: number | null }[]
            }
            return body.publications[0]?.scheduledAt ?? null
        })
        .toBe(
            Date.UTC(
                nextMonday.getUTCFullYear(),
                nextMonday.getUTCMonth(),
                nextMonday.getUTCDate(),
                9
            )
        )
})
