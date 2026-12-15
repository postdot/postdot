import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { authenticateAsAdmin } from './support/session'
for (const [locale, copy, theme] of [
    ['en', en, 'dark'],
    ['fr', fr, 'light'],
] as const) {
    for (const localCopy of [false, true]) {
        test(`protects a stored draft after initial read failure in ${locale} with local recovery ${localCopy}`, async ({
            page,
        }, info) => {
            await page.addInitScript(
                ({ locale, theme }) => {
                    localStorage.setItem('PARAGLIDE_LOCALE', locale)
                    localStorage.setItem('postdot-theme', theme)
                },
                { locale, theme }
            )
            await authenticateAsAdmin(page)
            const created = await page.request.post('/api/projects', {
                data: { name: 'Recovery desk' },
            })
            expect(created.status()).toBe(201)
            const { project } = await created.json()
            expect(
                (
                    await page.request.post(`/api/projects/${project.id}/channels`, {
                        data: { name: 'Manual destination' },
                    })
                ).status()
            ).toBe(201)
            const path = `/dashboard/projects/${project.id}/publications/new`
            const draftPath = `/api/projects/${project.id}/publication-composer-draft`
            const form = page.locator('[data-new-publication-form="true"]')
            const editor = page.getByRole('textbox', {
                name: copy.publication_new_source_content,
                exact: true,
            })
            let releaseRead: () => void = () => {}
            const readGate = new Promise<void>(resolve => {
                releaseRead = resolve
            })
            const initialEndpoint = `**${draftPath}*`
            await page.route(initialEndpoint, async route => {
                await readGate
                await route.continue()
            })
            const readStarted = page.waitForRequest(
                request =>
                    new URL(request.url()).pathname === draftPath && request.method() === 'GET'
            )
            await page.goto(path)
            await readStarted
            await expect(form).toHaveAttribute('inert', '')
            releaseRead()
            await expect(form).not.toHaveAttribute('inert', '')
            await page.unroute(initialEndpoint)
            const text = '  Protected announcement 👋\n\n**literal**\n'
            const saved = page.waitForResponse(
                response =>
                    new URL(response.url()).pathname === draftPath &&
                    response.request().method() === 'PUT' &&
                    response.ok()
            )
            await editor.fill(text)
            await saved
            const before = (await (await page.request.get(draftPath)).json()).draft
            expect(before.content.postContent).toBe(text)
            if (!localCopy)
                await page.evaluate(id => {
                    // Recovery keys carry the author after the project; match every author.
                    const prefix = `postdot:publication-composer:v1:${encodeURIComponent(id)}:`
                    for (const storage of [localStorage, sessionStorage])
                        for (const key of Object.keys(storage))
                            if (key.startsWith(prefix)) storage.removeItem(key)
                }, project.id)
            const endpoint = `**${draftPath}*`
            let writes = 0
            page.on('request', request => {
                if (
                    new URL(request.url()).pathname === draftPath &&
                    ['PUT', 'DELETE'].includes(request.method())
                )
                    writes++
            })
            await page.route(endpoint, route =>
                route.request().method() === 'GET'
                    ? route.fulfill({
                          status: 503,
                          json: { error: { code: 'unavailable', message: 'Temporary failure' } },
                      })
                    : route.continue()
            )
            await page.reload()
            await expect(
                page.getByRole('button', { name: copy.common_retry, exact: true })
            ).toBeVisible()
            await expect(form).toHaveAttribute('inert', '')
            // A local copy waits, untouched, until the saved draft can be compared with it.
            const recovery = page.locator('[data-new-publication-recovery="true"]')
            const restored = page.locator('[data-new-publication-restored="true"]')
            if (localCopy) await expect(recovery).toBeVisible()
            else await expect(recovery).toHaveCount(0)
            await expect(restored).toHaveCount(0)
            await page.setViewportSize({ width: 390, height: 900 })
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
            ).toBe(false)
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, info, 'draft-read-error.png')
            expect(writes).toBe(0)
            await page.unroute(endpoint)
            await page.getByRole('button', { name: copy.common_retry, exact: true }).click()
            // ADR-103 §6: once readable, the draft comes back without a question.
            await expect(restored).toBeVisible()
            expect((await (await page.request.get(draftPath)).json()).draft).toEqual(before)
            await expect
                .poll(() =>
                    editor
                        .locator('p')
                        .evaluateAll(nodes => nodes.map(node => node.textContent).join('\n'))
                )
                .toBe(text)
            await expect(form).not.toHaveAttribute('inert', '')
            const savedAgain = page.waitForResponse(
                response =>
                    new URL(response.url()).pathname === draftPath &&
                    response.request().method() === 'PUT' &&
                    response.ok()
            )
            await editor.fill(`${text}Continued after recovery`)
            await savedAgain
            const after = (await (await page.request.get(draftPath)).json()).draft
            expect(after.content.postContent).toBe(`${text}Continued after recovery`)
            expect(after.revision).toBeGreaterThan(before.revision)
        })
    }
}

for (const [locale, copy] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`retains the recovery decision and local copy when discard fails in ${locale}`, async ({
        page,
    }, info) => {
        await page.addInitScript(locale => localStorage.setItem('PARAGLIDE_LOCALE', locale), locale)
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'Discard reviewer',
                        email: `discard-${randomUUID()}@example.test`,
                        password: 'draft-recovery-password',
                    },
                })
            ).status()
        ).toBe(200)
        const response = await page.request.post('/api/projects', {
            data: { name: 'Discard desk' },
        })
        expect(response.status()).toBe(201)
        const { project } = await response.json()
        expect(
            (
                await page.request.post(`/api/projects/${project.id}/channels`, {
                    data: { name: 'Manual destination' },
                })
            ).status()
        ).toBe(201)
        const draftPath = `/api/projects/${project.id}/publication-composer-draft`
        await page.goto(`/dashboard/projects/${project.id}/publications/new`)
        const form = page.locator('[data-new-publication-form="true"]')
        await expect(form).not.toHaveAttribute('inert', '')
        const editor = page.getByRole('textbox', {
            name: copy.publication_new_source_content,
            exact: true,
        })
        const saved = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === draftPath &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await editor.fill('Keep this draft until discard succeeds')
        await saved
        await page.reload()
        const recovery = page.locator('[data-new-publication-restored="true"]')
        const startOver = recovery.getByRole('button', {
            name: copy.publication_new_recovery_start_over,
            exact: true,
        })
        await expect(startOver).toBeEnabled()
        const before = (await (await page.request.get(draftPath)).json()).draft
        const endpoint = `**${draftPath}*`
        await page.route(endpoint, route =>
            route.request().method() === 'DELETE'
                ? route.fulfill({
                      status: 503,
                      json: { error: { code: 'unavailable', message: 'Temporary failure' } },
                  })
                : route.continue()
        )
        await startOver.click()
        const confirmation = page.getByRole('dialog')
        await expect(confirmation).toBeVisible()
        const discard = confirmation.getByRole('button', {
            name: copy.editor_discard_changes,
            exact: true,
        })
        await discard.click()
        // A failed start over keeps the draft and says so where the person acted. The
        // composer stays inert under the panel, so its text is read once the panel closes.
        await expect(confirmation.getByRole('alert')).toBeVisible()
        expect((await (await page.request.get(draftPath)).json()).draft).toEqual(before)
        expect(
            await page.evaluate(id => {
                const prefix = `postdot:publication-composer:v1:${encodeURIComponent(id)}:`
                const key = Object.keys(localStorage).find(item => item.startsWith(prefix))
                return key === undefined ? null : localStorage.getItem(key)
            }, project.id)
        ).toContain('Keep this draft until discard succeeds')
        await page.setViewportSize({ width: 390, height: 900 })
        await captureEvidenceScreenshot(page, info, 'discard-error.png')
        await confirmation
            .getByRole('button', { name: copy.editor_keep_changes, exact: true })
            .click()
        await expect(confirmation).toHaveCount(0)
        // Closing the panel changes nothing: the decision is still open and the text stays.
        await expect(recovery).toBeVisible()
        await expect(editor).toHaveText('Keep this draft until discard succeeds')
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await page.unroute(endpoint)
        await startOver.click()
        await discard.click()
        await expect(recovery).toHaveCount(0)
        await expect(editor).toHaveText('')
        expect((await (await page.request.get(draftPath)).json()).draft).toBeNull()
    })
}

test('moves a recovered draft slot that has passed and says so', async ({ page }) => {
    const account = await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Past slot desk' },
    })
    expect(created.status()).toBe(201)
    const { project } = await created.json()
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Manual destination' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const draftPath = `/api/projects/${project.id}/publication-composer-draft`
    const pastSlot = '2020-01-01T09:00'
    const targetId = randomUUID()
    const saved = await page.request.put(draftPath, {
        data: {
            expectedRevision: 0,
            expectedDraftId: undefined,
            expectedUserId: account.userId,
            content: {
                postTitle: '',
                postContent: 'Recovered announcement',
                sourceMedia: [],
                publicationTargets: [
                    {
                        id: targetId,
                        channelId: channel.id,
                        content: '',
                        deliveryMode: 'manual',
                        scheduledAt: pastSlot,
                    },
                ],
                publicationTagIds: [],
                defaultDeliveryMode: 'manual',
                defaultScheduledAt: pastSlot,
                customizedTargetIds: [],
                customizedContentTargetIds: [],
                activePublicationTabId: targetId,
                activeContentScopeId: 'shared',
            },
        },
    })
    expect(saved.status()).toBe(200)

    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    const moved = page.locator('[data-new-publication-schedule-moved="true"]')
    await expect(moved).toBeVisible()
    await expect(moved).toContainText(en.publication_new_schedule_moved)
    await expect(
        page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
    ).toHaveText('Recovered announcement')

    await expect
        .poll(
            async () => {
                const { draft } = await (await page.request.get(draftPath)).json()
                return draft?.content?.defaultScheduledAt
            },
            { timeout: 15_000 }
        )
        .not.toBe(pastSlot)

    await page.locator('button[name="publication-action"][value="schedule"]').click()
    await expect(page).toHaveURL(/\/posts\//)
})
