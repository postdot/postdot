import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { accounts, login } from './composer-account-fixture'
import { file, waitForStoredUpload } from './media-upload-fixture'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
// A compose that outlives its session: revalidation, an ended session during an upload, and
// the local copy that must survive each of them.
for (const sameAuthor of [false, true]) {
    test(`revalidating the same project ${sameAuthor ? 'preserves the same author composition' : 'resets composition for a different author'}`, async ({
        page,
    }) => {
        const data = await accounts(page, 'default')
        try {
            await page.goto(data.url)
            const form = page.locator('[data-new-publication-form]')
            await expect(form).not.toHaveAttribute('inert', '')
            const content = page.getByRole('textbox', { name: 'Content', exact: true })
            await expect(content).toHaveAttribute('contenteditable', 'true')
            const saved = page.waitForResponse(
                response =>
                    new URL(response.url()).pathname === data.endpoint &&
                    response.request().method() === 'PUT' &&
                    response.ok()
            )
            const text = 'Original author in-memory composition'
            await content.fill(text)
            await saved
            // Renew the same account or switch accounts without unmounting this tab.
            const changed = await page.request.post('/api/auth/sign-in/email', {
                data: {
                    email: sameAuthor ? data.ownerEmail : data.memberEmail,
                    password: data.password,
                },
            })
            expect(changed.status()).toBe(200)
            await page.getByRole('link', { name: 'Channels', exact: true }).click()
            await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
            await page.evaluate(projectId => {
                const url = new URL(location.href)
                url.searchParams.set('projectId', projectId)
                history.pushState(history.state, '', url)
                dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
            }, data.project.id)
            await expect(
                page
                    .getByText(sameAuthor ? 'Original author' : 'Second author', { exact: true })
                    .first()
            ).toBeVisible()
            await page.getByRole('link', { name: 'New post', exact: true }).click()
            await expect(form).not.toHaveAttribute('inert', '')
            await expect(content).toHaveAttribute('contenteditable', 'true')
            await expect(content).toHaveText(sameAuthor ? text : '')
            if (!sameAuthor) {
                expect(
                    (await (await data.member.request.get(data.endpoint)).json()).draft
                ).toBeNull()
                const key = `postdot:publication-composer:v1:${encodeURIComponent(data.project.id)}:user:${encodeURIComponent(data.second.id)}`
                expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
            }
        } finally {
            await data.close()
        }
    })
}

for (const [locale, copy, theme] of [
    ['en', en, 'dark'],
    ['fr', fr, 'light'],
] as const) {
    for (const action of ['autosave', 'create'] as const) {
        test(`an expired composer session offers sign-in and retains the author copy after ${action} in ${locale}`, async ({
            page,
        }, info) => {
            test.setTimeout(90_000)
            await page.addInitScript(
                ({ locale, theme }) => {
                    localStorage.setItem('PARAGLIDE_LOCALE', locale)
                    localStorage.setItem('postdot-theme', theme)
                },
                { locale, theme }
            )
            const data = await accounts(page, 'default')
            const mutationStarted = Promise.withResolvers<void>()
            const mutationGate = Promise.withResolvers<void>()
            try {
                await page.goto(data.url)
                const form = page.locator('[data-new-publication-form]')
                await expect(form).not.toHaveAttribute('inert', '')
                const content = page.getByRole('textbox', {
                    name: copy.publication_new_source_content,
                    exact: true,
                })
                await expect(content).toHaveAttribute('contenteditable', 'true')
                const method = action === 'autosave' ? 'PUT' : 'POST'
                const endpoint =
                    action === 'autosave' ? data.endpoint : `/api/projects/${data.project.id}/posts`
                await page.route(
                    url => url.pathname === endpoint,
                    async route => {
                        if (route.request().method() === method) {
                            mutationStarted.resolve()
                            await mutationGate.promise
                        }
                        await route.continue()
                    }
                )
                const refused = page.waitForResponse(
                    response =>
                        response.status() === 401 &&
                        response.request().method() === method &&
                        new URL(response.url()).pathname === endpoint
                )
                const text = 'Keep my text through session renewal'
                await content.fill(text)
                if (action === 'create')
                    await page
                        .getByRole('button', {
                            name: copy.publication_new_create_draft,
                            exact: true,
                        })
                        .click()
                await mutationStarted.promise
                expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
                mutationGate.resolve()
                await refused
                await expect(
                    page.getByRole('button', {
                        name: copy.composer_session_ended_sign_in,
                        exact: true,
                    })
                ).toBeVisible()
                await expect(form).toHaveAttribute('inert', '')
                if (action === 'autosave') {
                    await expect(page.locator('[data-channel-selected]')).toHaveCSS(
                        'transform',
                        'none'
                    )
                    await captureEvidenceScreenshot(page, info, 'session-ended-desktop.png')
                    await page.setViewportSize({ width: 390, height: 844 })
                    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
                    expect(
                        await page.evaluate(
                            () => document.documentElement.scrollWidth <= innerWidth
                        )
                    ).toBe(true)
                    await captureEvidenceScreenshot(page, info, 'session-ended-mobile.png')
                }
                await page
                    .getByRole('button', { name: copy.composer_session_ended_sign_in, exact: true })
                    .click()
                await expect(page).toHaveURL(/\/login\?continue=/)
                await login(page, data.ownerEmail, data.password, {
                    email: copy.auth_email,
                    password: copy.auth_password,
                    submit: copy.auth_sign_in_button,
                })
                await expect(page).toHaveURL(data.url)
                // ADR-103 §6: the draft is restored without a question.
                await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
                await expect(content).toHaveAttribute('contenteditable', 'true')
                await expect(content).toHaveText(text)
            } finally {
                mutationGate.resolve()
                await data.close()
            }
        })
    }
}
test('a session refusal during an upload keeps the file and text and resumes after sign-in', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        const text = 'Text kept while the upload session ends'
        await page.getByRole('textbox', { name: 'Content', exact: true }).fill(text)
        const uploads = `**/api/projects/${data.project.id}/media/uploads/**`
        await page.route(uploads, route =>
            route.request().method() === 'PUT' ? route.abort('failed') : route.continue()
        )
        await page.locator('input[type=file]').setInputFiles(file)
        const retry = page.getByRole('button', { name: `Retry upload ${file.name}`, exact: true })
        await expect(retry).toBeVisible()
        await waitForStoredUpload(page, data.owner.id)
        await page.unroute(uploads)

        // The session ends while the interrupted file is still waiting for a retry.
        expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
        await retry.click()

        const signIn = page.getByRole('button', { name: 'Sign in again', exact: true })
        await expect(signIn).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
        await signIn.click()
        await expect(page).toHaveURL(/\/login\?continue=/)
        await login(page, data.ownerEmail, data.password)
        await expect(page).toHaveURL(data.url)

        // ADR-103 §6: the draft is restored without a question.
        await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(text)
        const files = page.locator('[data-media-upload-recovery]')
        await expect(files).toBeVisible()
        await files.getByRole('button', { name: /^Resume/ }).click()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
        const created = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === `/api/projects/${data.project.id}/posts` &&
                response.request().method() === 'POST'
        )
        await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
        const response = await created
        expect(response.status()).toBe(201)
        expect(response.request().postDataJSON().sourceContent.media).toHaveLength(1)
        const library = await page.request.get(`/api/projects/${data.project.id}/media`)
        expect((await library.json()).media).toHaveLength(1)
    } finally {
        await data.close()
    }
})

test('a session that ends mid-upload offers sign-in without losing the held creation', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const data = await accounts(page, 'default')
    const uploadStarted = Promise.withResolvers<void>()
    const uploadGate = Promise.withResolvers<void>()
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        const text = 'Text held while the upload is running'
        const saved = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await page.getByRole('textbox', { name: 'Content', exact: true }).fill(text)
        await saved

        const uploadPath = `/api/projects/${data.project.id}/media/uploads/`
        await page.route(
            url => url.pathname.startsWith(uploadPath),
            async route => {
                if (route.request().method() !== 'PUT') return route.continue()
                uploadStarted.resolve()
                await uploadGate.promise
                await route.continue()
            }
        )
        await page.locator('input[type=file]').setInputFiles(file)
        await uploadStarted.promise
        await waitForStoredUpload(page, data.owner.id)
        await expect(
            page.getByRole('button', { name: 'Save as draft', exact: true })
        ).toBeDisabled()

        expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
        const refusedUpload = page.waitForResponse(
            response =>
                new URL(response.url()).pathname.startsWith(uploadPath) &&
                response.request().method() === 'PUT' &&
                response.status() === 401
        )
        uploadGate.resolve()
        await refusedUpload
        const signIn = page.getByRole('button', { name: 'Sign in again', exact: true })
        await expect(signIn).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
        await signIn.click()
        const recoveredDraft = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'GET' &&
                response.ok()
        )
        await login(page, data.ownerEmail, data.password)
        await recoveredDraft
        await expect(page).toHaveURL(data.url)
        await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(text)
        const files = page.locator('[data-media-upload-recovery]')
        await expect(files).toBeVisible()
        await files.getByRole('button', { name: 'Resume', exact: true }).click()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
    } finally {
        uploadGate.resolve()
        await data.close()
    }
})

test('an upload refused by an ended session alone offers sign-in without another edit', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const data = await accounts(page, 'default')
    let release: () => void = () => {}
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        await page
            .getByRole('textbox', { name: 'Content', exact: true })
            .fill('Text before the upload is refused')
        // Let the autosave settle so the refusal can only come from the upload.
        await expect
            .poll(async () => (await (await page.request.get(data.endpoint)).json()).draft)
            .not.toBeNull()
        const gate = new Promise<void>(resolve => {
            release = resolve
        })
        await page.route(`**/api/projects/${data.project.id}/media/uploads/**`, async route => {
            if (route.request().method() !== 'PUT') return route.continue()
            await gate
            await route.continue()
        })
        await page.locator('input[type=file]').setInputFiles(file)
        expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
        release()

        await expect(page.getByRole('button', { name: 'Sign in again', exact: true })).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
    } finally {
        release()
        await data.close()
    }
})

test('a library read refused by an ended session offers sign-in from the composer', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        await page.locator('input[type=file]').setInputFiles(file)
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
        await expect
            .poll(
                async () =>
                    (await (await page.request.get(data.endpoint)).json()).draft?.content
                        .sourceMedia
            )
            .toHaveLength(1)
        await page.getByRole('button', { name: 'Add media', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByText(file.name)).toBeVisible()

        expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
        await dialog.getByRole('searchbox', { name: 'Search media' }).fill('pixel')

        await expect(page.getByRole('button', { name: 'Sign in again', exact: true })).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
    } finally {
        await data.close()
    }
})
