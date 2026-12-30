import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

test('a draft that misses its title says so on its chip', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Long reads', profile: 'medium' },
    })
    expect(created.status()).toBe(201)
    const { channel } = (await created.json()) as { channel: { id: string } }
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            sourceContent: { body: { format: 'plain_text', text: 'Bread is back' }, media: [] },
        },
    })
    expect(post.status()).toBe(201)
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await page.getByText(en.editor_target_review_required, { exact: true }).first().hover()
    await expect(
        page.getByText(en.editor_field_required.replace('{field}', 'Title'), { exact: true })
    ).toBeVisible()
})
