import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { openChannelOption } from './support/post-editor'
const quotedUrl = 'https://x.com/postdot/status/1790000000000000001'

test('quotes a channel post picked from its published posts and previews the quoted card', async ({
    page,
}, info) => {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'dark')
    })
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Quote editor',
                    email: `quote-${randomUUID()}@example.test`,
                    password: 'quote-editor-password',
                },
            })
        ).status()
    ).toBe(200)
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Quotes', timeZone: 'UTC' } })
    ).json()
    const { channel } = await (
        await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'X', profile: 'x' },
        })
    ).json()
    const post = (title: string, text: string, scheduledAt?: number) =>
        page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title,
                sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                publications: [
                    {
                        channelId: channel.id,
                        deliveryMode: 'manual',
                        ...(scheduledAt === undefined ? {} : { scheduledAt }),
                    },
                ],
            },
        })
    // An earlier post on the channel, published by hand, is offered as a quote target.
    const earlier = await post('Launch', 'We launched today', Date.now() + 60_000)
    expect(earlier.status(), await earlier.text()).toBe(201)
    const published = (await earlier.json()).publications[0]
    expect(
        (
            await page.request.post(
                `/api/projects/${project.id}/publications/${published.id}/publish`,
                { data: { externalUrl: quotedUrl, externalId: '1790000000000000001' } }
            )
        ).status()
    ).toBe(200)
    const made = await post('Follow-up', 'One week later')
    expect(made.status()).toBe(201)
    const publication = (await made.json()).publications[0]
    const base = `/api/projects/${project.id}/publications/${publication.id}`
    const draft = async () => (await (await page.request.get(`${base}/editor`)).json()).editor.draft

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/dashboard/projects/${project.id}/publications/${publication.id}`)
    const chip = page.locator('[data-channel-option="/quoteUrl"]')
    await expect(chip).toHaveText('Post to quote')

    const popover = await openChannelOption(page, '/quoteUrl')
    const field = popover.getByRole('textbox', { name: 'Post to quote', exact: true })
    await expect(field).toHaveValue('')
    await popover.getByRole('button', { name: /We launched today/ }).click()
    await expect(field).toHaveValue(quotedUrl)
    const card = page.locator('[data-quote-preview]')
    await expect(card).toContainText('Quoted post')
    await expect(card).toContainText('@postdot')
    await expect(card).toHaveAttribute('href', quotedUrl)
    await expect.poll(async () => (await draft()).content.quoteUrl).toBe(quotedUrl)

    // A link that names no X post is reported beside the option before scheduling.
    await field.fill('https://example.com/not-a-post')
    await expect
        .poll(async () =>
            (await draft()).validationIssues.map((issue: { code: string }) => issue.code)
        )
        .toContain('quote.url_invalid')
    await expect(card).toHaveCount(1)
    await field.fill(quotedUrl)
    await expect.poll(async () => (await draft()).validationIssues).toEqual([])
    await page.keyboard.press('Escape')
    await expect(chip).toContainText('x.com/postdot/status')

    await captureEvidenceScreenshot(page, info, 'quote-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await chip.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await captureEvidenceScreenshot(page, info, 'quote-mobile.png', { fullPage: true })

    const reopened = await openChannelOption(page, '/quoteUrl')
    await reopened.getByRole('button', { name: 'Remove quote', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect.poll(async () => (await draft()).content.quoteUrl ?? null).toBeNull()
})
