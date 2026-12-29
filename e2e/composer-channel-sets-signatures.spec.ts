import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// The composer owes the project its saved choices: a new post starts with the default
// signature already in the text, and one click on a channel set selects the channels the set
// still reaches, leaving the person free to adjust them.

test.use({ timezoneId: 'UTC' })

test('a new post starts with the default signature and a set selects its channels in one click', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Sets and signatures ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `sets-signatures-${randomUUID()}@example.test`,
    })

    const channelIds: string[] = []
    for (const name of ['Set newsletter', 'Set social', 'Set extra']) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }

    const setResponse = await page.request.post(`/api/projects/${projectId}/channel-sets`, {
        data: { name: 'Weekly newsletter', channelIds: [channelIds[0], channelIds[1]] },
    })
    expect(setResponse.status()).toBe(201)

    const signatureText = '#weekly'
    const signatureResponse = await page.request.post(`/api/projects/${projectId}/signatures`, {
        data: { text: signatureText, isDefault: true },
    })
    expect(signatureResponse.status()).toBe(201)
    const secondSignature = '- The team'
    const secondResponse = await page.request.post(`/api/projects/${projectId}/signatures`, {
        data: { text: secondSignature },
    })
    expect(secondResponse.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    // The default signature is already in the text, so the preview and the counts are true.
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await expect(editor).toHaveText(signatureText)

    // One click on the set selects its channels; the third channel stays unselected.
    await page
        .getByRole('button', { name: en.channel_set_apply.replace('{name}', 'Weekly newsletter') })
        .click()
    await expect(
        page.locator('[data-channel-selected-button][data-channel-id="' + channelIds[0] + '"]')
    ).toBeVisible()
    await expect(
        page.locator('[data-channel-selected-button][data-channel-id="' + channelIds[1] + '"]')
    ).toBeVisible()
    await expect(
        page.locator('[data-channel-available][data-channel-id="' + channelIds[2] + '"]')
    ).toBeVisible()

    // The toolbar offers another signature, inserted at the caret rather than appended at
    // publish time.
    await editor.click()
    await editor.press('Control+End')
    await page.getByRole('button', { name: en.signatures_insert, exact: true }).click()
    await page.getByRole('button', { name: secondSignature, exact: true }).click()
    await expect(editor).toHaveText(signatureText + secondSignature)
})

test('a default signature cannot replace a slow server draft', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    const base = `/api/projects/${projectId}`
    const draft = `${base}/publication-composer-draft`
    const saved = await page.request.put(draft, {
        data: {
            expectedRevision: 0,
            content: {
                postTitle: '',
                postContent: 'Words from another device',
                sourceMedia: [],
                publicationTargets: [],
                publicationTagIds: [],
                defaultDeliveryMode: 'manual',
                defaultScheduledAt: '',
                customizedTargetIds: [],
                customizedContentTargetIds: [],
                activePublicationTabId: 'shared',
            },
        },
    })
    expect(saved.ok()).toBe(true)
    const signature = await page.request.post(`${base}/signatures`, {
        data: { text: '#weekly', isDefault: true },
    })
    expect(signature.ok()).toBe(true)
    const signatures = page.waitForResponse(
        response => new URL(response.url()).pathname === `${base}/signatures`
    )
    await page.route(
        url => url.pathname === draft,
        async route => {
            if (route.request().method() === 'GET') {
                await (await signatures).finished()
                // Let the page render the signature before it receives the draft.
                await page.evaluate(
                    () =>
                        new Promise<void>(resolve =>
                            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                        )
                )
            }
            await route.continue()
        }
    )
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(
        page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
    ).toHaveText('Words from another device')
})
