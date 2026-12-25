import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// Studio is often opened at http://192.168…, where a browser takes away what it reserves for
// HTTPS. The tests run on localhost, which keeps it all, so it is taken away here.
test('Studio works where the browser withholds what needs HTTPS', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
        Object.defineProperty(window, 'isSecureContext', { value: false })
        Object.defineProperty(crypto, 'randomUUID', { value: undefined })
        Object.defineProperty(crypto, 'subtle', { value: undefined })
        Object.defineProperty(navigator, 'clipboard', { value: undefined })
        Reflect.deleteProperty(Navigator.prototype, 'serviceWorker')
        Reflect.deleteProperty(window, 'caches')
    })
    const { projectId } = await createAuthenticatedProject(page)
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channel.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await page
        .getByRole('textbox', { name: en.publication_new_source_content, exact: true })
        .fill('Written over plain HTTP')
    await page.getByRole('button', { name: en.publication_new_create_draft, exact: true }).click()
    // Leaving at once would cancel the request that saves the post.
    await expect(page).toHaveURL(/\/posts\//)
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.getByText('Written over plain HTTP').first()).toBeVisible()

    // The live connection is open: a post made elsewhere arrives by itself.
    const { id } = (
        (await (await page.request.get(`/api/projects/${projectId}/channels`)).json()) as {
            channels: { id: string }[]
        }
    ).channels[0]!
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Arrived live' }, media: [] },
            publications: [{ channelId: id, deliveryMode: 'manual', publishNow: true }],
        },
    })
    expect(created.status()).toBe(201)
    await expect(page.getByText('Arrived live').first()).toBeVisible()

    // Nothing can be shared to Studio here; the page that would receive it still opens.
    await page.goto('/dashboard/share')
    await expect(page.getByText(en.capture_missing_title)).toBeVisible()
    expect(errors).toEqual([])
})
