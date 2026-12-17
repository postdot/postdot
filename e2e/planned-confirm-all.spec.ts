import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

// QA N3/N4: a post is Planned while any of its channels still waits, so confirming one channel
// of three leaves the post in the Planned tab with its progress stated, and "Confirm all" — the
// one choice about the post — schedules every channel that is left.
test.use({ timezoneId: 'UTC' })

interface TestChannel {
    id: string
    name: string
}

const title = 'Confirm all from the queue'

async function setup(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Confirm all operator',
                    email: `confirm-all-${suffix}@example.test`,
                    password: 'confirm-all-browser-password-123',
                },
            })
        ).status()
    ).toBe(200)
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Confirm all ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }
    const channels: TestChannel[] = []
    for (const name of ['Field notes', 'Studio log', 'Reading list']) {
        const response = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        channels.push(((await response.json()) as { channel: TestChannel }).channel)
    }
    // The composer's own shape, written once: three dated channels, all of them Planned.
    const posted = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title,
            sourceContent: { body: { text: title, format: 'plain_text' }, media: [] },
            publications: channels.map(channel => ({
                channelId: channel.id,
                deliveryMode: 'manual',
                scheduledAt: Date.now() + 86_400_000,
                planned: true,
            })),
        },
    })
    expect(posted.status()).toBe(201)
    const { post } = (await posted.json()) as { post: { id: string } }
    await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), 'en')
    return { project, channels, postId: post.id }
}

test('confirms one channel, keeps the post planned, then confirms the rest in one go', async ({
    page,
}) => {
    test.setTimeout(180_000)
    const { project, channels, postId } = await setup(page)
    const first = channels[0]!

    const statesOf = async () => {
        const response = await page.request.get(`/api/projects/${project.id}/publications?limit=50`)
        const body = (await response.json()) as {
            publications: { channelId: string; state: string }[]
        }
        return new Map(
            body.publications
                .filter(item => channels.some(channel => channel.id === item.channelId))
                .map(item => [item.channelId, item.state])
        )
    }

    await page.goto(`/dashboard/projects/${project.id}/posts/${postId}`)
    // One channel confirmed, by hand, from its own schedule settings.
    const settingsButton = (channel: TestChannel) =>
        page.getByRole('button', {
            name: `${channel.name}: ${en.publication_new_schedule_settings}`,
            exact: true,
        })
    await settingsButton(first).click()
    await page.getByRole('button', { name: en.publication_confirm_schedule, exact: true }).click()
    await expect.poll(async () => (await statesOf()).get(first.id)).toBe('scheduled')
    await expect(page.getByText(/1 of 3 channels? confirmed/)).toBeVisible()

    // The page reads the confirmed channel, not a stale plan: no second confirm for it.
    await settingsButton(first).click()
    await expect(
        page.getByRole('button', { name: en.publication_confirm_schedule, exact: true })
    ).toHaveCount(0)
    await page.keyboard.press('Escape')

    // N3: the post stays under the tab that lists work somebody still has to confirm.
    await page.getByRole('link', { name: en.nav_queue, exact: true }).first().click()
    await page.getByRole('tab', { name: new RegExp(en.queue_planned_tab) }).click()
    await expect(page.getByRole('link', { name: title })).toBeVisible()

    // N4: coming back to the post inside the app reads what the server holds, so the page says
    // one channel is confirmed and offers the remaining two, never a second confirm for the first.
    await page.getByRole('link', { name: title }).click()
    await expect(page).toHaveURL(new RegExp(`/posts/${postId}`))
    await expect(page.getByText(/1 of 3 channels? confirmed/)).toBeVisible()

    // The rest in one choice: every waiting channel goes through, and the post is scheduled.
    await page.getByRole('button', { name: en.publication_confirm_all, exact: true }).click()
    await expect
        .poll(async () => [...(await statesOf()).values()].sort().join(','))
        .toBe('scheduled,scheduled,scheduled')
    await expect(
        page.getByRole('button', { name: en.publication_confirm_all, exact: true })
    ).toHaveCount(0)

    // And the Planned tab no longer lists it.
    await page.getByRole('link', { name: en.nav_queue, exact: true }).first().click()
    await page.getByRole('tab', { name: new RegExp(en.queue_planned_tab) }).click()
    await expect(page.getByRole('link', { name: title })).toHaveCount(0)
})
