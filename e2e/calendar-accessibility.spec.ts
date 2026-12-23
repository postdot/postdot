import { expect, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

for (const colorScheme of ['light', 'dark'] as const) {
    test(`every calendar view reads well to assistive technology, ${colorScheme}`, async ({
        page,
    }) => {
        await page.addInitScript(theme => localStorage.setItem('postdot-theme', theme), colorScheme)
        const { projectId } = await createAuthenticatedProject(page)
        await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: 'Hand channel' },
        })
        for (const view of ['month', 'week', 'day', 'agenda']) {
            await page.goto(`/dashboard/projects/${projectId}/overview?view=${view}`)
            await expect(page.locator('[data-calendar="reui"]')).toBeVisible()
            const { violations } = await new AxeBuilder({ page })
                .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
                .analyze()
            expect(
                violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html.slice(0, 120)}`),
                view
            ).toEqual([])
        }
    })
}
