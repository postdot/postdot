import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// The row that asks for a person holds the most: it lost its title between a phone and a wide
// screen, then its action and its menu.
test('a row that needs attention keeps its title, action and menu at every width', async ({
    page,
}) => {
    const { projectId } = await createAuthenticatedProject(page)
    const channelIds: string[] = []
    for (const name of ['Harbour noticeboard', 'Readers letter']) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name },
        })
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }
    const title = 'Call for field photographs'
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title,
            sourceContent: {
                headline: title,
                body: { format: 'plain_text', text: 'We are looking for photographs of harbours.' },
                media: [],
            },
            publications: channelIds.map(channelId => ({
                channelId,
                deliveryMode: 'manual',
                scheduledAt: Date.now() + 1_500,
            })),
        },
    })
    expect(created.status()).toBe(201)
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${projectId}/publications/due`)
            return ((await due.json()) as { publications: unknown[] }).publications.length
        })
        .toBe(2)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const link = page.locator('[data-queue-row-link]').first()
    await expect(link).toHaveText(title)
    for (const width of [390, 700, 900, 1100, 1300, 1600]) {
        await page.setViewportSize({ width, height: 800 })
        const parts = {
            title: link,
            state: page.locator('[data-queue-confirmation-pending]').first(),
            action: page.locator('[data-publication-action="record-published"]').first(),
            menu: page
                .getByRole('button', { name: en.queue_row_actions.replace('{title}', title) })
                .first(),
        }
        for (const [name, part] of Object.entries(parts)) {
            const shown = await part.evaluate(element => {
                const box = element.getBoundingClientRect()
                // What is drawn at its two ends is the part itself, not what covers or cuts it.
                return [box.left + 3, box.right - 3].every(x => {
                    const top = document.elementFromPoint(x, box.top + box.height / 2)
                    return top !== null && (element.contains(top) || top.contains(element))
                })
            })
            expect(shown, `${name} at ${width}`).toBe(true)
        }
        expect(
            await link.evaluate(element => element.scrollWidth - element.clientWidth),
            `title cut at ${width}`
        ).toBeLessThanOrEqual(0)
    }
})
