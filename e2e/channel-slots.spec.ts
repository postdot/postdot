import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { renderCatalogMessage } from './support/catalog'

// 0.8 candidate 1: a channel's usual posting times are set in the cadence
// dialog, and the composer offers the next free slot as its first schedule
// choice. The saved publication must land exactly on the slot the lookup
// returned before the click.
test.use({ timezoneId: 'UTC' })

test('sets posting times and schedules the next post into the next free slot', async ({ page }) => {
    test.setTimeout(180_000)
    const suffix = randomUUID().slice(0, 8)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Slots operator',
                    email: `slots-${suffix}@example.test`,
                    password: 'slots-browser-password-123',
                },
            })
        ).status()
    ).toBe(200)
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Slots ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: `Newsroom ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string; name: string } }

    // Set a Monday 09:00 posting time in the cadence dialog's weekly grid.
    await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), 'en')
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await page
        .getByRole('button', {
            name: renderCatalogMessage(en.channel_manage, 'en', { channel: channel.name }),
        })
        .click()
    await page.getByRole('menuitem', { name: en.cadence_action }).click()
    const dialog = page.getByRole('dialog')
    await expect(
        dialog.getByRole('heading', {
            name: renderCatalogMessage(en.cadence_title, 'en', { channel: channel.name }),
        })
    ).toBeVisible()
    const monday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(
        new Date(Date.UTC(2026, 0, 5))
    )
    await dialog
        .getByRole('button', {
            name: `${en.slots_add_time_short}: ${monday}`,
            exact: true,
        })
        .click()
    await dialog
        .getByLabel(renderCatalogMessage(en.slots_time_label, 'en', { day: monday }), {
            exact: true,
        })
        .fill('09:00')
    await dialog.getByRole('button', { name: en.cadence_save, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const rulesResponse = await page.request.get(
        `/api/projects/${project.id}/channels/${channel.id}/cadence`
    )
    const rules = (await rulesResponse.json()) as {
        rules: { slots: { weekday: number; minuteOfDay: number }[] } | null
    }
    expect(rules.rules?.slots).toEqual([{ weekday: 1, minuteOfDay: 540 }])

    // The lookup the composer will use, captured before composing.
    const lookupResponse = await page.request.post(
        `/api/projects/${project.id}/channels/find-slots`,
        { data: { channelIds: [channel.id], count: 1 } }
    )
    expect(lookupResponse.status()).toBe(200)
    const lookup = (await lookupResponse.json()) as {
        hasSlots: boolean
        exhausted: boolean
        slots: { at: number }[]
    }
    expect(lookup.hasSlots).toBe(true)
    expect(lookup.exhausted).toBe(false)
    const expectedAt = lookup.slots[0]!.at
    expect(new Date(expectedAt).getUTCDay()).toBe(1)
    expect(new Date(expectedAt).getUTCHours()).toBe(9)

    // Compose, open the schedule settings, take the next free slot, schedule.
    // The composer's only channel starts selected.
    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await expect(page.getByRole('button', { name: channel.name, exact: true })).toBeVisible()
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill('Slot launch post')
    await page.locator('[data-publication-schedule-disclosure="true"] summary').click()
    const nextFreeSlot = page.getByRole('button', {
        name: en.composer_next_free_slot_button,
        exact: true,
    })
    await expect(nextFreeSlot).toBeVisible()
    await nextFreeSlot.click()
    await expect(page.getByText('Chosen slot:', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: en.publication_new_schedule_manual }).click()
    await expect
        .poll(async () => {
            const response = await page.request.get(
                `/api/projects/${project.id}/publications?channelId=${channel.id}&limit=100`
            )
            const body = (await response.json()) as {
                publications: { scheduledAt: number | null; state: string }[]
            }
            return body.publications[0]?.scheduledAt ?? null
        })
        .toBe(expectedAt)
})
