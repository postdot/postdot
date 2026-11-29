import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

for (const rootSize of [14, 16, 20]) {
    test(`centers the switch thumb at a ${rootSize}px root font size`, async ({ page }) => {
        await page.goto('/')
        const signup = await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: 'Switch operator',
                email: `switch-${randomUUID()}@postdot.local`,
                password: 'switch-test-password',
            },
        })
        expect(signup.ok()).toBe(true)
        const created = await page.request.post('/api/projects', {
            data: { name: `Switch project ${randomUUID()}` },
        })
        expect(created.status()).toBe(201)
        const { project } = await created.json()
        await page.goto(`/dashboard/projects/${project.id}/overview`)
        await page.evaluate(size => {
            document.documentElement.style.fontSize = `${size}px`
        }, rootSize)
        await expect(page.locator('html')).toHaveCSS('font-size', `${rootSize}px`)
        await page.getByRole('button', { name: 'Search Postdot', exact: true }).click()
        const track = page.getByRole('switch', { name: 'All projects', exact: true })

        const near = (rootSize * 3) / 16
        const far = (rootSize * 21) / 16
        for (const checked of [true, false]) {
            if (!checked) await track.click()
            await expect(track).toHaveAttribute('aria-checked', String(checked))
            await expect.soft
                .poll(
                    () =>
                        track.locator('[data-slot="switch-thumb"]').evaluate(thumb => {
                            const outer = thumb.parentElement!.getBoundingClientRect()
                            const inner = thumb.getBoundingClientRect()
                            return {
                                left: inner.left - outer.left,
                                right: outer.right - inner.right,
                                top: inner.top - outer.top,
                                bottom: outer.bottom - inner.bottom,
                            }
                        }),
                    { message: `Thumb gaps with checked=${checked}`, timeout: 2000 }
                )
                .toEqual({
                    left: checked ? far : near,
                    right: checked ? near : far,
                    top: near,
                    bottom: near,
                })
        }
    })
}
