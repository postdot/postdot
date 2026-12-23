import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

// The mobile navigation sheet is the Studio's side sheet: it must open, follow
// a drag toward its edge with resistance, dismiss on a release past the
// threshold, and still close on Escape.
test('the mobile sheet follows a drag and dismisses past the threshold', async ({ page }) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const suffix = randomUUID().slice(0, 8)
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Sheet tester',
            email: `sheet-${suffix}@example.test`,
            password: 'sheet-tester-password',
        },
    })
    const created = await page.request.post('/api/projects', { data: { name: 'Sheet desk' } })
    const { project } = (await created.json()) as { project: { id: string } }

    await page.goto(`/dashboard/projects/${project.id}/overview`)
    const trigger = page.locator('[data-slot="sidebar-trigger"]')
    const sheet = page.locator('[role="dialog"]')

    await trigger.click()
    await expect(sheet).toBeVisible()
    // The panel is at rest once two frames in a row find it whole and in the same place: its
    // transform alone also reads "none" before the enter spring starts.
    await expect
        .poll(() =>
            sheet.evaluate(
                element =>
                    new Promise<boolean>(resolve => {
                        const before = element.getBoundingClientRect()
                        requestAnimationFrame(() =>
                            requestAnimationFrame(() => {
                                const after = element.getBoundingClientRect()
                                resolve(
                                    after.x === before.x &&
                                        after.left >= 0 &&
                                        after.right <= window.innerWidth
                                )
                            })
                        )
                    })
            )
        )
        .toBe(true)
    const openBox = await sheet.boundingBox()
    expect(openBox).not.toBeNull()
    const side = await sheet.getAttribute('data-side')
    const direction = side === 'left' ? -1 : 1

    // One continuous drag: the panel follows the pointer with resistance,
    // then the release past the threshold dismisses it.
    const startX = openBox!.x + openBox!.width / 2
    const startY = openBox!.y + 200
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + direction * 60, startY, { steps: 6 })
    const draggedBox = await sheet.boundingBox()
    // Movement is in the drag direction and damped by the elastic follow.
    expect((draggedBox!.x - openBox!.x) * direction).toBeGreaterThan(10)
    expect(Math.abs(draggedBox!.x - openBox!.x)).toBeLessThan(60)
    await page.mouse.move(startX + direction * 220, startY, { steps: 8 })
    await page.mouse.up()
    await expect(sheet).toHaveCount(0)

    // Escape still closes a reopened sheet.
    await trigger.click()
    await expect(sheet).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
})
