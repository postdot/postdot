import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'
test('persists channel filtering and moves a selected schedule', async ({ page }) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Calendar operator',
            email: `calendar-${randomUUID()}@example.test`,
            password: 'calendar-evidence-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Editorial calendar' } })
    ).json()
    for (const name of ['Newsroom', 'Community']) {
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, { data: { name } })
        ).json()
        for (let i = 0; i < 2; i++)
            await page.request.post(`/api/projects/${project.id}/posts`, {
                data: {
                    title: `${name} update ${i + 1}`,
                    sourceContent: {
                        body: { format: 'plain_text', text: 'An update for our readers.' },
                        media: [],
                    },
                    publications: [
                        {
                            channelId: channel.id,
                            deliveryMode: 'manual',
                            scheduledAt: Date.now() + (i + 1) * 86400000,
                        },
                    ],
                },
            })
    }
    const channelList = await (
        await page.request.get(`/api/projects/${project.id}/channels`)
    ).json()
    const community = channelList.channels.find((c: { name: string }) => c.name === 'Community')
    const created = await (
        await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'Published announcement',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Already shared.' },
                    media: [],
                },
                publications: [
                    {
                        channelId: community.id,
                        deliveryMode: 'manual',
                        scheduledAt: Date.now() + 500,
                    },
                ],
            },
        })
    ).json()
    await expect
        .poll(async () =>
            (
                await page.request.post(
                    `/api/projects/${project.id}/publications/${created.publications[0].id}/publish`,
                    { data: {} }
                )
            ).status()
        )
        .toBe(200)
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    await expect(page.locator('[data-channel-marks="true"]').first()).toBeVisible()
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Newsroom', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/channelIds=/)
    await expect(page.locator('[data-active-filters]')).toContainText('Newsroom')
    await page.reload()
    await expect(page.locator('[data-active-filters]')).toContainText('Newsroom')
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Published', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/states=published/)
    await expect(page.locator('[data-active-filters]')).toContainText('Published')
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Published', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.locator('[data-channel-marks="true"]').first().click()
    await page.getByRole('button', { name: 'Select all visible', exact: true }).click()
    await page.getByRole('button', { name: 'Move by…', exact: true }).click()
    await expect(page.locator('[data-move-preview]')).toBeVisible()
    await page.getByLabel('Amount', { exact: true }).fill('100')
    await page.getByLabel('Direction', { exact: true }).click()
    await page.getByRole('option', { name: 'earlier', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Nothing was moved.')
    await expect(
        page.getByRole('button', { name: 'Move 2 publications', exact: true })
    ).toBeDisabled()
    await page.getByLabel('Direction', { exact: true }).click()
    await page.getByRole('option', { name: 'later', exact: true }).click()
    await page.getByLabel('Amount', { exact: true }).fill('1')
    const before = (
        await (await page.request.get(`/api/projects/${project.id}/publications`)).json()
    ).publications
    const response = page.waitForResponse(
        r => r.url().endsWith('/publications/schedule') && r.request().method() === 'PATCH'
    )
    await page.getByRole('button', { name: 'Move 2 publications', exact: true }).click()
    const moved = await response
    expect(moved.status()).toBe(200)
    const body = moved.request().postDataJSON()
    expect(Object.keys(body.scheduledTimes)).toHaveLength(2)
    const updated = (await moved.json()).publications
    expect(updated).toHaveLength(2)
    for (const item of updated) {
        const previous = before.find((p: { id: string }) => p.id === item.id)
        expect(item.scheduledAt - previous.scheduledAt).toBe(86400000)
    }
    expect(Math.abs(updated[1].scheduledAt - updated[0].scheduledAt)).toBeGreaterThanOrEqual(
        86400000
    )

    await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('keeps three posts scheduled within one hour readable in week and day views', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Calendar density operator',
            email: `calendar-dense-${randomUUID()}@example.test`,
            password: 'calendar-evidence-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Dense hour calendar' } })
    ).json()
    const channels: { id: string; name: string }[] = []
    for (const name of ['Editorial', 'Community', 'Newsletter']) {
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, { data: { name } })
        ).json()
        channels.push(channel)
    }

    // Schedule three multi-channel posts inside the same future UTC hour (10:05, 10:20, 10:40)
    // and one post in the next hour (11:00) to verify nothing bleeds across hours.
    const tomorrow = new Date(Date.now() + 86_400_000)
    const baseHourUtc = Date.UTC(
        tomorrow.getUTCFullYear(),
        tomorrow.getUTCMonth(),
        tomorrow.getUTCDate(),
        10,
        0,
        0,
        0
    )
    const dateKey = new Date(baseHourUtc).toISOString().slice(0, 10)
    const titles = ['Morning dispatch', 'Mid-hour update', 'Late-hour note']
    const offsets = [5, 20, 40]
    for (let i = 0; i < titles.length; i++) {
        const scheduledAt = baseHourUtc + offsets[i]! * 60_000
        await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: titles[i],
                sourceContent: {
                    body: { format: 'plain_text', text: `${titles[i]} body.` },
                    media: [],
                },
                publications: channels.map(channel => ({
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt,
                })),
            },
        })
    }
    await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Next hour post',
            sourceContent: {
                body: { format: 'plain_text', text: 'Scheduled at the next hour.' },
                media: [],
            },
            publications: [
                {
                    channelId: channels[0]!.id,
                    deliveryMode: 'manual',
                    scheduledAt: baseHourUtc + 60 * 60_000,
                },
            ],
        },
    })

    for (const view of ['week', 'day'] as const) {
        await page.goto(`/dashboard/projects/${project.id}/overview?view=${view}&date=${dateKey}`)
        const slot = page.locator(
            `[data-slot="event-calendar-time-slot"][data-day="${dateKey}"][data-time="10:00"]`
        )
        const nextSlot = page.locator(
            `[data-slot="event-calendar-time-slot"][data-day="${dateKey}"][data-time="11:00"]`
        )
        await expect(slot).toBeVisible()
        await expect(nextSlot).toBeVisible()

        // ADR-103 §3: each multi-channel post at the same minute is one entry, so 3 posts -> 1
        // visible entry + "+2" overflow trigger, staying inside the 10:00 hour bounds.
        const firstEvent = slot.locator('[data-slot="event-calendar-event"]')
        const moreButton = slot.locator('[data-slot="event-calendar-more"]')
        await expect(firstEvent).toHaveCount(1)
        await expect(firstEvent).toContainText('Morning dispatch')
        await expect(moreButton).toBeVisible()
        await expect(moreButton).toContainText('+2')

        // Capture every box in one evaluation: the checklist above the calendar
        // loads lazily and can shift the page between separate measurements.
        const boxes = await page.evaluate(
            ({ day, slotTime, nextSlotTime }) => {
                const rect = (selector: string) => {
                    const element = document.querySelector(selector)
                    if (element === null) return null
                    const { x, y, width, height } = element.getBoundingClientRect()
                    return { x, y, width, height }
                }
                const slotSelector = `[data-slot="event-calendar-time-slot"][data-day="${day}"]`
                return {
                    slot: rect(`${slotSelector}[data-time="${slotTime}"]`),
                    firstEvent: rect(
                        `${slotSelector}[data-time="${slotTime}"] [data-slot="event-calendar-event"]`
                    ),
                    more: rect(
                        `${slotSelector}[data-time="${slotTime}"] [data-slot="event-calendar-more"]`
                    ),
                    nextEvent: rect(
                        `${slotSelector}[data-time="${nextSlotTime}"] [data-slot="event-calendar-event"]`
                    ),
                }
            },
            { day: dateKey, slotTime: '10:00', nextSlotTime: '11:00' }
        )
        expect(boxes.slot).not.toBeNull()
        expect(boxes.firstEvent).not.toBeNull()
        expect(boxes.more).not.toBeNull()
        expect(boxes.nextEvent).not.toBeNull()
        // First event and "+2" trigger do not overlap each other and stay inside the 10:00 cell.
        expect(boxes.firstEvent!.y + boxes.firstEvent!.height).toBeLessThanOrEqual(
            boxes.more!.y + 1
        )
        expect(boxes.more!.y + boxes.more!.height).toBeLessThanOrEqual(
            boxes.slot!.y + boxes.slot!.height + 1
        )
        // Nothing from 10:00 overlaps the 11:00 entry.
        expect(boxes.more!.y + boxes.more!.height).toBeLessThanOrEqual(boxes.nextEvent!.y + 1)

        // Opening the "+2" popover lists all three posts cleanly with their channel marks.
        await moreButton.click()
        const popover = page.locator('[data-slot="event-calendar-more-popover"]')
        await expect(popover).toBeVisible()
        await expect(popover.locator('[data-slot="event-calendar-event"]')).toHaveCount(3)
        for (const title of titles) {
            await expect(popover).toContainText(title)
        }
        await page.keyboard.press('Escape')
        await expect(popover).toBeHidden()
    }
})
