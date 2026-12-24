import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { accounts, login } from './composer-account-fixture'
import { signOut } from './locale'
import { file, waitForStoredUpload } from './media-upload-fixture'
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { fromStudio } from './support/origin'

// Who the composer believes it is writing for: two authors sharing one project keep separate
// local recovery, a tab left on a previous account cannot write into the signed-in one, a
// withdrawn project stops server writes, and an expired session offers sign-in without
// losing the text or the upload it was holding.

test('separates local recovery for two authors sharing a project and restores the original author', async ({
    page,
}, info) => {
    test.setTimeout(90_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        const matcher = `**${data.endpoint}*`
        await page.route(matcher, route =>
            route.request().method() === 'PUT'
                ? route.fulfill({
                      status: 503,
                      json: { error: { code: 'unavailable', message: 'Temporary failure' } },
                  })
                : route.continue()
        )
        const refused = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'PUT'
        )
        await page
            .getByRole('textbox', { name: 'Content', exact: true })
            .fill('Private local text from the original author')
        expect((await refused).status()).toBe(503)
        await page.unroute(matcher)
        await signOut(page)
        await expect(page).toHaveURL(/\/login/)
        await login(page, data.memberEmail, data.password)
        await page.goto(data.url)
        await expect(form).toHaveAttribute('aria-busy', 'false')
        await captureEvidenceScreenshot(page, info, 'second-author-composer.png')
        await expect(page.locator('[data-new-publication-restored]')).toHaveCount(0)
        await expect(page.locator('[data-composer-conflict]')).toHaveCount(0)
        await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText('')
        const saved = page.waitForResponse(
            response =>
                response.url().endsWith(data.endpoint) &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await page
            .getByRole('textbox', { name: 'Content', exact: true })
            .fill('Independent text from the second author')
        await saved
        expect((await (await data.admin.request.get(data.endpoint)).json()).draft).toBeNull()
        await signOut(page)
        await expect(page).toHaveURL(/\/login/)
        await login(page, data.ownerEmail, data.password)
        await page.goto(data.url)
        // ADR-103 §6: the original author's draft is restored without a question.
        await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(
            'Private local text from the original author'
        )
        expect(
            (await (await data.member.request.get(data.endpoint)).json()).draft.content.postContent
        ).toBe('Independent text from the second author')
    } finally {
        await data.close()
    }
})

for (const variant of ['saved', 'unsaved'] as const) {
    test(`a ${variant} tab left on the previous account cannot write into the signed-in account`, async ({
        page,
    }) => {
        test.setTimeout(90_000)

        const data = await accounts(page, 'default')
        try {
            await page.goto(data.url)
            const form = page.locator('[data-new-publication-form]')
            await expect(form).not.toHaveAttribute('inert', '')
            const stale = page.getByRole('textbox', { name: 'Content', exact: true })
            if (variant === 'saved') {
                const first = page.waitForResponse(
                    response =>
                        response.url().endsWith(data.endpoint) &&
                        response.request().method() === 'PUT' &&
                        response.ok()
                )
                await stale.fill('Original author text')
                await first
            }

            const other = await page.context().newPage()
            await other.goto('/login')
            await other.request.post('/api/auth/sign-out', { headers: fromStudio })
            await other.goto('/login')
            await login(other, data.memberEmail, data.password)

            const refused = page.waitForResponse(
                response =>
                    response.url().endsWith(data.endpoint) && response.request().method() === 'PUT'
            )
            await stale.fill('Original author text, continued after the account changed')
            const response = await refused
            expect(response.status()).toBe(409)
            await expect(page.getByText('Your account changed in another tab')).toBeVisible()
            await expect(
                page.getByRole('button', { name: 'Reload page', exact: true })
            ).toBeVisible()
            expect((await (await data.member.request.get(data.endpoint)).json()).draft).toBeNull()
            const current = await other.request.get(data.endpoint)
            expect((await current.json()).draft).toBeNull()
            await other.close()
        } finally {
            await data.close()
        }
    })
}

test('keeps local text and refuses server writes after project access is withdrawn', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const data = await accounts(page, 'default')
    try {
        const memberPage = await data.member.newPage()
        await memberPage.goto(data.url)
        await expect(memberPage.locator('[data-new-publication-form]')).not.toHaveAttribute(
            'inert',
            ''
        )
        // Retain unsaved work before revocation; the live guard may remove
        // the editor before a post-revocation keystroke can produce a request.
        const matcher = `**${data.endpoint}*`
        await memberPage.route(matcher, route =>
            route.request().method() === 'PUT'
                ? route.fulfill({
                      status: 503,
                      json: { error: { code: 'unavailable', message: 'Temporary failure' } },
                  })
                : route.continue()
        )
        const content = memberPage.getByRole('textbox', { name: 'Content', exact: true })
        const [unsavedRequest] = await Promise.all([
            memberPage.waitForRequest(
                request =>
                    new URL(request.url()).pathname === data.endpoint && request.method() === 'PUT'
            ),
            content.fill('Local text retained after access was withdrawn'),
        ])
        await expect(
            memberPage.getByText('Not saved yet. Keep this tab open and retry.', { exact: true })
        ).toBeVisible()
        expect((await (await data.member.request.get(data.endpoint)).json()).draft).toBeNull()
        await memberPage.unroute(matcher)
        let writesAfterRemoval = 0
        memberPage.on('request', request => {
            if (new URL(request.url()).pathname === data.endpoint && request.method() === 'PUT')
                writesAfterRemoval++
        })
        const members = await data.admin.request.get(`/api/projects/${data.project.id}/members`)
        expect(members.status()).toBe(200)
        const membership = (
            (await members.json()).members as { id: string; userId: string }[]
        ).find(item => item.userId === data.second.id)
        expect(membership).toBeDefined()
        expect(
            (
                await data.admin.request.delete(
                    `/api/projects/${data.project.id}/members/${membership!.id}`
                )
            ).status()
        ).toBe(200)

        await expect(memberPage.getByText('Project access removed', { exact: true })).toBeVisible({
            timeout: 25_000,
        })
        await expect(content).toHaveCount(0)
        expect(writesAfterRemoval).toBe(0)
        const refused = await data.member.request.put(data.endpoint, {
            data: unsavedRequest.postDataJSON(),
        })
        expect([403, 404]).toContain(refused.status())
        const stored = await memberPage.evaluate(
            prefix =>
                Object.keys(localStorage)
                    .filter(key => key.startsWith(prefix))
                    .map(key => localStorage.getItem(key)),
            `postdot:publication-composer:v1:${encodeURIComponent(data.project.id)}:user:${encodeURIComponent(data.second.id)}`
        )
        expect(stored).toHaveLength(1)
        expect(stored[0]).toContain('Local text retained after access was withdrawn')
    } finally {
        await data.close()
    }
})

test('a tab left on the previous account cannot create a publication for the signed-in account', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        const saved = page.waitForResponse(
            response =>
                response.url().endsWith(data.endpoint) &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await page
            .getByRole('textbox', { name: 'Content', exact: true })
            .fill('Text from the original author')
        await saved

        const other = await page.context().newPage()
        await other.goto('/login')
        await other.request.post('/api/auth/sign-out', { headers: fromStudio })
        await other.goto('/login')
        await login(other, data.memberEmail, data.password)

        const created = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === `/api/projects/${data.project.id}/posts` &&
                response.request().method() === 'POST'
        )
        await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
        expect((await created).status()).toBe(409)
        await expect(page).toHaveURL(/\/publications\/new/)
        await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(
            'Text from the original author'
        )
        const listed = await other.request.get(`/api/projects/${data.project.id}/publications`)
        expect(listed.status()).toBe(200)
        expect((await listed.json()).publications).toHaveLength(0)
        await other.close()
    } finally {
        await data.close()
    }
})

test('a conflict comparison in a tab on the previous account never shows the signed-in account draft', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        const content = page.getByRole('textbox', { name: 'Content', exact: true })
        const saved = page.waitForResponse(
            response =>
                response.url().endsWith(data.endpoint) &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await content.fill('Original author text')
        await saved
        const first = (await (await page.request.get(data.endpoint)).json()).draft
        // A newer save from the same author makes this tab's next autosave a real conflict.
        expect(
            (
                await page.request.put(data.endpoint, {
                    data: {
                        expectedRevision: first.revision,
                        expectedDraftId: first.id,
                        content: { ...first.content, postContent: 'Newer text from another tab' },
                    },
                })
            ).status()
        ).toBe(200)
        await content.fill('Original author text, edited again')
        await expect(page.getByText('This draft changed in another tab')).toBeVisible()

        const other = await page.context().newPage()
        await other.goto('/login')
        await other.request.post('/api/auth/sign-out', { headers: fromStudio })
        await other.goto('/login')
        await login(other, data.memberEmail, data.password)
        const secret = 'Second author private draft'
        const own = (await (await other.request.get(data.endpoint)).json()).draft
        expect(own).toBeNull()
        expect(
            (
                await other.request.put(data.endpoint, {
                    data: {
                        expectedRevision: 0,
                        content: { ...first.content, postContent: secret },
                    },
                })
            ).status()
        ).toBe(200)

        await page.getByRole('button', { name: 'Compare versions', exact: true }).click()
        await expect(page.getByText('Your account changed in another tab')).toBeVisible()
        await expect(page.getByText(secret)).toHaveCount(0)
        await expect(page.getByRole('button', { name: /use .*version|replace/i })).toHaveCount(0)
        await other.close()
    } finally {
        await data.close()
    }
})

test('keeps a pending local recovery when discard detects an account change', async ({
    page,
}, info) => {
    test.setTimeout(90_000)
    const data = await accounts(page, 'default')
    try {
        await page.goto(data.url)
        const form = page.locator('[data-new-publication-form]')
        await expect(form).not.toHaveAttribute('inert', '')
        const content = page.getByRole('textbox', { name: 'Content', exact: true })
        const saved = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'PUT' &&
                response.ok()
        )
        await content.fill('Earlier server recovery')
        await saved
        const matcher = `**${data.endpoint}*`
        await page.route(matcher, route =>
            route.request().method() === 'PUT'
                ? route.fulfill({
                      status: 503,
                      json: { error: { code: 'unavailable', message: 'Temporary failure' } },
                  })
                : route.continue()
        )
        const refusedSave = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'PUT'
        )
        const local = 'Latest text exists only in the original author browser copy'
        await content.fill(local)
        expect((await refusedSave).status()).toBe(503)
        await page.unroute(matcher)
        await page.reload()
        const recovery = page.locator('[data-new-publication-restored]')
        await expect(content).toHaveText(local)
        const startOver = recovery.getByRole('button', { name: 'Start over', exact: true })
        await expect(startOver).toBeEnabled()
        // Cookie changes are shared with this tab; the pending recovery still belongs to A.
        const other = await page.context().newPage()
        await other.request.post('/api/auth/sign-out', { headers: fromStudio })
        await other.goto('/login')
        await login(other, data.memberEmail, data.password)
        const refusedDiscard = page.waitForResponse(
            response =>
                new URL(response.url()).pathname === data.endpoint &&
                response.request().method() === 'DELETE'
        )
        await startOver.click()
        const discardConfirmation = page.getByRole('dialog')
        await expect(discardConfirmation).toBeVisible()
        await discardConfirmation
            .getByRole('button', { name: 'Discard changes', exact: true })
            .click()
        expect((await refusedDiscard).status()).toBe(409)
        await expect(page.getByText('Your account changed in another tab')).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
        await discardConfirmation
            .getByRole('button', { name: 'Keep your changes', exact: true })
            .click()
        await expect(discardConfirmation).toHaveCount(0)
        // Capture the settled channel rail after the recovery dialog changes page geometry.
        await expect(page.locator('[data-channel-selected]')).toHaveCSS('transform', 'none')
        await captureEvidenceScreenshot(page, info, 'account-changed-desktop.png')
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.locator('[data-channel-selected]')).toHaveCSS('transform', 'none')
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        await captureEvidenceScreenshot(page, info, 'account-changed-mobile.png')
        const key = `postdot:publication-composer:v1:${encodeURIComponent(data.project.id)}:user:${encodeURIComponent(data.owner.id)}`
        await expect
            .poll(() =>
                page.evaluate(key => [localStorage.getItem(key), sessionStorage.getItem(key)], key)
            )
            .toEqual([expect.stringContaining(local), expect.stringContaining(local)])
        expect((await (await data.member.request.get(data.endpoint)).json()).draft).toBeNull()
        await other.request.post('/api/auth/sign-out', { headers: fromStudio })
        await page.goto('/login')
        await login(page, data.ownerEmail, data.password)
        await page.goto(data.url)
        await expect(recovery).toBeVisible()
        await expect(content).toHaveText(local)
        await other.close()
    } finally {
        await data.close()
    }
})

// Folded from composer-session-renewal.spec.ts.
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
                headers: fromStudio,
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
                expect(
                    (
                        await page.request.post('/api/auth/sign-out', { headers: fromStudio })
                    ).status()
                ).toBe(200)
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
        expect(
            (await page.request.post('/api/auth/sign-out', { headers: fromStudio })).status()
        ).toBe(200)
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

        expect(
            (await page.request.post('/api/auth/sign-out', { headers: fromStudio })).status()
        ).toBe(200)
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
        expect(
            (await page.request.post('/api/auth/sign-out', { headers: fromStudio })).status()
        ).toBe(200)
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

        expect(
            (await page.request.post('/api/auth/sign-out', { headers: fromStudio })).status()
        ).toBe(200)
        await dialog.getByRole('searchbox', { name: 'Search media' }).fill('pixel')

        await expect(page.getByRole('button', { name: 'Sign in again', exact: true })).toBeVisible()
        await expect(form).toHaveAttribute('inert', '')
    } finally {
        await data.close()
    }
})
