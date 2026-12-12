import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

// PUB-01: the explicit month view on a phone fits all seven columns instead of
// leaving the last ones off-screen behind a wide floor with no pan affordance.
test('fits all seven month columns in a phone viewport', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Phone month reviewer',
                    email: `phone-month-${randomUUID()}@example.test`,
                    password: 'phone-month-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Phone month desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const scheduled = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Phone month post' }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86_400_000,
                },
            ],
        },
    })
    expect(scheduled.ok()).toBe(true)

    await page.goto(`/dashboard/projects/${project.id}/overview?view=month`)
    const headers = page.locator('[data-slot="event-calendar-month-header"] [role="columnheader"]')
    await expect(headers).toHaveCount(7)
    const boxes = await headers.evaluateAll(nodes =>
        nodes.map(node => {
            const rect = (node as HTMLElement).getBoundingClientRect()
            return { right: rect.right, width: rect.width }
        })
    )
    for (const box of boxes) {
        expect(box.width).toBeGreaterThan(0)
        expect(box.right).toBeLessThanOrEqual(390)
    }
    // PUB-01 residual: in a phone-width cell the chip keeps a truncated title (touch has
    // no hover to recover it from), stays fully in view, and its accessible name carries
    // the full title for assistive technology.
    const chip = page.locator('[data-slot="event-calendar-event"]').first()
    await expect(chip).toBeVisible()
    await expect(chip).toHaveAccessibleName(/Phone month post/)
    const chipBox = await chip.boundingBox()
    expect(chipBox).not.toBeNull()
    expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(390)
    await expect(page.getByText('Phone month post').first()).toBeVisible()
})

// rc-journeys-01: at phone width a raw centre tap on the Month toggle must
// switch the calendar to the month grid.
test('raw tap on the Month toggle switches views at phone width', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Phone toggle reviewer',
                    email: `phone-toggle-${randomUUID()}@example.test`,
                    password: 'phone-toggle-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Phone toggle desk' },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Toggle channel' },
    })
    expect(channelResponse.status()).toBe(201)

    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const monthToggle = page.getByRole('button', { name: 'Month', exact: true })
    await expect(monthToggle).toBeVisible()
    await expect(monthToggle).toHaveAttribute('aria-pressed', 'false')
    const toggleBox = await monthToggle.boundingBox()
    if (toggleBox === null) throw new Error('The Month toggle has no bounding box')
    await page.mouse.click(toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2)
    await expect(monthToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
        page.locator('[data-slot="event-calendar-month-header"] [role="columnheader"]')
    ).toHaveCount(7)
})
