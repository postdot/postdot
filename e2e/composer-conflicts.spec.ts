import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, test, type Page, type BrowserContext } from '@playwright/test'

import de from '../apps/web/messages/de.json' with { type: 'json' }
import en from '../apps/web/messages/en.json' with { type: 'json' }
import es from '../apps/web/messages/es.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { authenticateAsAdmin } from './support/session'

// What the composer answers when two writers, one lost response or an unreadable draft meet:
// genuine tabs in one browser context resolve a real conflict, compare tag identities, media
// order and version accessibility text, retry a single write without creating a post, and
// recover without writing when the conflict read itself fails.

test.use({ reducedMotion: 'reduce' })

async function setup(page: Page, context: BrowserContext) {
    await authenticateAsAdmin(page)
    const made = await page.request.post('/api/projects', { data: { name: 'Concurrent desk' } })
    expect(made.status()).toBe(201)
    const { project } = await made.json()
    expect(
        (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: 'Manual desk' },
            })
        ).status()
    ).toBe(201)
    const url = `/dashboard/projects/${project.id}/publications/new`
    const endpoint = `/api/projects/${project.id}/publication-composer-draft`
    const other = await context.newPage()
    await page.goto(url)
    await other.goto(url)
    for (const tab of [page, other])
        await expect(tab.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
    return { project, other, endpoint }
}

// These are genuine tabs in one context, sharing cookies and localStorage.
for (const [locale, copy, theme] of [
    ['en', en, 'dark'],
    ['fr', fr, 'light'],
] as const) {
    for (const choice of ['local', 'saved'] as const) {
        test(`resolves a real two-tab draft conflict with the ${choice} version in ${locale}`, async ({
            page,
            context,
        }, info) => {
            test.setTimeout(90_000)
            await context.addInitScript(
                ({ locale, theme }) => {
                    localStorage.setItem('PARAGLIDE_LOCALE', locale)
                    localStorage.setItem('postdot-theme', theme)
                },
                { locale, theme }
            )
            const { other, endpoint } = await setup(page, context)
            const firstEditor = page.getByRole('textbox', {
                name: copy.publication_new_source_content,
                exact: true,
            })
            const secondEditor = other.getByRole('textbox', {
                name: copy.publication_new_source_content,
                exact: true,
            })
            await expect(firstEditor).toHaveAttribute('contenteditable', 'true')
            await expect(secondEditor).toHaveAttribute('contenteditable', 'true')
            async function saveFirst(text: string) {
                const saved = page.waitForResponse(
                    response =>
                        new URL(response.url()).pathname === endpoint &&
                        response.request().method() === 'PUT' &&
                        response.ok()
                )
                await firstEditor.fill(text)
                await saved
            }
            await saveFirst('Version A from the first tab')
            const refused = other.waitForResponse(
                response =>
                    new URL(response.url()).pathname === endpoint &&
                    response.request().method() === 'PUT'
            )
            await secondEditor.fill('Version B from the second tab')
            expect((await refused).status()).toBe(409)
            await expect(
                other.getByText(copy.composer_conflict_notice, { exact: true })
            ).toBeVisible()
            await expect(
                other.getByRole('button', { name: copy.publication_new_create_draft, exact: true })
            ).toBeDisabled()
            let secondWrites = 0
            other.on('request', request => {
                if (new URL(request.url()).pathname === endpoint && request.method() === 'PUT')
                    secondWrites++
            })
            await secondEditor.fill('Version B continued locally')
            await saveFirst('Version A continued after the conflict')
            expect(secondWrites).toBe(0)
            expect(
                (await (await page.request.get(endpoint)).json()).draft.content.postContent
            ).toBe('Version A continued after the conflict')
            await other.reload()
            const comparison = other.locator('[data-composer-conflict]')
            await expect(comparison).toBeVisible()
            await expect(
                comparison.getByRole('region', { name: copy.composer_conflict_local, exact: true })
            ).toContainText('Version B continued locally')
            await expect(
                comparison.getByRole('region', { name: copy.composer_conflict_saved, exact: true })
            ).toContainText('Version A continued after the conflict')
            for (const width of [1440, 390]) {
                await other.setViewportSize({ width, height: 900 })
                expect(
                    await other.evaluate(() => document.documentElement.scrollWidth > innerWidth)
                ).toBe(false)
                expect((await new AxeBuilder({ page: other }).analyze()).violations).toEqual([])
                await captureEvidenceScreenshot(other, info, `comparison-${width}.png`)
            }
            const downloading = other.waitForEvent('download')
            await comparison
                .getByRole('button', { name: copy.composer_conflict_download, exact: true })
                .click()
            const download = await downloading
            const path = await download.path()
            expect(path).not.toBeNull()
            const versions = JSON.parse(await readFile(path!, 'utf8'))
            expect(versions.local.postContent).toBe('Version B continued locally')
            expect(versions.saved.postContent).toBe('Version A continued after the conflict')
            if (choice === 'local') {
                await saveFirst('Version A changed during comparison')
                await comparison
                    .getByRole('button', { name: copy.composer_conflict_replace, exact: true })
                    .click()
                await expect(comparison.getByRole('alert')).toBeVisible()
                await expect(
                    comparison.getByRole('region', {
                        name: copy.composer_conflict_saved,
                        exact: true,
                    })
                ).toContainText('Version A changed during comparison')
                expect(
                    (await (await page.request.get(endpoint)).json()).draft.content.postContent
                ).toBe('Version A changed during comparison')
                await comparison
                    .getByRole('button', { name: copy.composer_conflict_replace, exact: true })
                    .click()
            } else
                await comparison
                    .getByRole('button', { name: copy.composer_conflict_use_saved, exact: true })
                    .click()
            await expect(comparison).toHaveCount(0)
            const expected =
                choice === 'local'
                    ? 'Version B continued locally'
                    : 'Version A continued after the conflict'
            await expect(secondEditor).toHaveAttribute('contenteditable', 'true')
            await expect(secondEditor).toHaveText(expected)
            expect(
                (await (await page.request.get(endpoint)).json()).draft.content.postContent
            ).toBe(expected)
            await expect(firstEditor).toHaveAttribute('contenteditable', 'true')
            await expect(firstEditor).toHaveText(
                choice === 'local'
                    ? 'Version A changed during comparison'
                    : 'Version A continued after the conflict'
            )
            await other.close()
        })
    }
}

test('guards stale discard and draft recreation while retaining legacy delete compatibility', async ({
    page,
    context,
}) => {
    const { other, endpoint } = await setup(page, context)
    const saved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await page.getByRole('textbox', { name: 'Content', exact: true }).fill('Original identity')
    await saved
    const first = (await (await page.request.get(endpoint)).json()).draft
    const guard = { expectedRevision: first.revision, expectedDraftId: first.id }
    const guardedDelete = `${endpoint}?${new URLSearchParams({ expectedRevision: String(first.revision), expectedDraftId: first.id })}`
    expect((await page.request.delete(guardedDelete)).status()).toBe(200)
    const created = await page.request.put(endpoint, {
        data: {
            expectedRevision: 0,
            content: { ...first.content, postContent: 'Replacement identity' },
        },
    })
    expect(created.status()).toBe(200)
    const replacement = (await created.json()).draft
    expect(replacement.id).not.toBe(first.id)
    expect(replacement.revision).toBe(first.revision)
    expect(
        (await other.request.put(endpoint, { data: { ...guard, content: first.content } })).status()
    ).toBe(409)
    expect((await other.request.delete(guardedDelete)).status()).toBe(409)
    expect((await (await page.request.get(endpoint)).json()).draft).toEqual(replacement)
    expect((await page.request.delete(endpoint)).status()).toBe(200)
    await other.close()
})

test('creating a post from an older tab does not delete the newer recovery draft', async ({
    page,
    context,
}) => {
    const { other, endpoint } = await setup(page, context)
    const saved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await page
        .getByRole('textbox', { name: 'Content', exact: true })
        .fill('Post from the first tab')
    await saved
    const first = (await (await page.request.get(endpoint)).json()).draft
    expect(
        (
            await other.request.put(endpoint, {
                data: {
                    expectedRevision: first.revision,
                    expectedDraftId: first.id,
                    content: { ...first.content, postContent: 'Newer recovery from another tab' },
                },
            })
        ).status()
    ).toBe(200)
    await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
    await expect(page).toHaveURL(/\/posts\/[^/]+$/)
    expect((await (await page.request.get(endpoint)).json()).draft.content.postContent).toBe(
        'Newer recovery from another tab'
    )
    await other.close()
})

test('keeps both choices blocked after a failed conflict read, then recovers without writing', async ({
    page,
    context,
}) => {
    const { other, endpoint } = await setup(page, context)
    const saved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await page
        .getByRole('textbox', { name: 'Content', exact: true })
        .fill('Server version before read failure')
    await saved
    const refused = other.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint && response.request().method() === 'PUT'
    )
    await other
        .getByRole('textbox', { name: 'Content', exact: true })
        .fill('Local version before read failure')
    expect((await refused).status()).toBe(409)
    const matcher = `**${endpoint}*`
    await other.route(matcher, route =>
        route.request().method() === 'GET'
            ? route.fulfill({
                  status: 503,
                  json: { error: { code: 'unavailable', message: 'Temporary failure' } },
              })
            : route.continue()
    )
    await other.getByRole('button', { name: en.composer_conflict_review, exact: true }).click()
    const comparison = other.locator('[data-composer-conflict]')
    await expect(comparison.getByRole('alert')).toBeVisible()
    await expect(comparison.getByText(en.composer_conflict_removed, { exact: true })).toHaveCount(0)
    await expect(
        comparison.getByRole('button', { name: en.composer_conflict_replace, exact: true })
    ).toBeDisabled()
    await expect(
        comparison.getByRole('button', { name: en.composer_conflict_start_new, exact: true })
    ).toBeDisabled()
    await other.unroute(matcher)
    await comparison
        .getByRole('button', { name: en.composer_conflict_refresh, exact: true })
        .click()
    await expect(
        comparison.getByRole('region', { name: en.composer_conflict_saved, exact: true })
    ).toContainText('Server version before read failure')
    await comparison
        .getByRole('button', { name: en.composer_conflict_use_saved, exact: true })
        .click()
    const otherEditor = other.getByRole('textbox', { name: 'Content', exact: true })
    await expect(otherEditor).toHaveAttribute('contenteditable', 'true')
    await expect(otherEditor).toHaveText('Server version before read failure')
    await other.close()
})

test('returning from channel setup keeps the same-tab draft without a false conflict', async ({
    page,
    context,
}) => {
    const { other, endpoint } = await setup(page, context)
    const saved = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await page
        .getByRole('textbox', { name: 'Content', exact: true })
        .fill('Same-tab draft across channel setup')
    await saved
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const loaded = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint &&
            response.request().method() === 'GET' &&
            response.ok()
    )
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await loaded
    const form = page.locator('[data-new-publication-form]')
    await expect(form).toHaveAttribute('aria-busy', 'false')
    await expect(form).not.toHaveAttribute('inert', '')
    await expect(page.locator('[data-composer-conflict]')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveAttribute(
        'contenteditable',
        'true'
    )
    await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(
        'Same-tab draft across channel setup'
    )
    await other.close()
})

test('resumes after a save committed during channel navigation without a false conflict', async ({
    page,
    context,
}) => {
    const { other, endpoint } = await setup(page, context)
    let releaseResponse: () => void = () => {}
    let markCommitted: () => void = () => {}
    let markResponseFinished: () => void = () => {}
    const responseFinished = new Promise<void>(resolve => {
        markResponseFinished = resolve
    })
    const committed = new Promise<void>(resolve => {
        markCommitted = resolve
    })
    const responseGate = new Promise<void>(resolve => {
        releaseResponse = resolve
    })
    const matcher = `**${endpoint}*`
    await page.route(matcher, async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        markCommitted()
        await responseGate
        await route.fulfill({ response })
        markResponseFinished()
    })
    await page
        .getByRole('textbox', { name: 'Content', exact: true })
        .fill('Committed while visiting channel setup')
    await committed
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    releaseResponse()
    await responseFinished
    await page.unroute(matcher)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    const form = page.locator('[data-new-publication-form]')
    await expect(form).toHaveAttribute('aria-busy', 'false')
    await expect(form).not.toHaveAttribute('inert', '')
    await expect(page.locator('[data-composer-conflict]')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveAttribute(
        'contenteditable',
        'true'
    )
    await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toHaveText(
        'Committed while visiting channel setup'
    )
    await other.close()
})

// Folded from composer-conflict-identities.spec.ts.
async function upload(page: Page, projectId: string, filename: string, portrait: boolean) {
    const bytes = portrait
        ? await readFile(
              new URL('../apps/web/src/assets/sample-social-portrait.jpg', import.meta.url)
          )
        : Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
              'base64'
          )
    const response = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType: portrait ? 'image/jpeg' : 'image/png',
            expectedSize: bytes.length,
            defaultAccessibilityText:
                'Asset default must not replace the version accessibility text',
        },
    })
    expect(response.status()).toBe(201)
    const { upload } = await response.json()
    const path = `/api/projects/${projectId}/media/uploads/${upload.intentId}`
    expect((await page.request.put(path, { data: bytes })).status()).toBe(200)
    const finalized = await page.request.post(`${path}/finalize`)
    expect(finalized.status()).toBe(200)
    return (await finalized.json()).media.asset.id as string
}

async function setupIdentityComparison(page: Page) {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Conflict identity reviewer',
            email: `conflict-identity-${randomUUID()}@example.test`,
            password: 'conflict-identity-password',
        },
    })
    expect(signup.status()).toBe(200)
    const { user } = await signup.json()
    const created = await page.request.post('/api/projects', { data: { name: 'Comparison desk' } })
    expect(created.status()).toBe(201)
    const { project } = await created.json()
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Community bulletin' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const tagIds: string[] = []
    for (const name of ['Release', 'Maintenance']) {
        const response = await page.request.post(`/api/projects/${project.id}/tags`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        tagIds.push((await response.json()).tag.id)
    }
    expect(
        (await page.request.post(`/api/projects/${project.id}/tags/${tagIds[0]}/archive`)).ok()
    ).toBe(true)
    const filenames = ['launch-portrait.jpg', `maintenance-${'diagram'.repeat(12)}.png`]
    const first = await upload(page, project.id, filenames[0]!, true)
    const second = await upload(page, project.id, filenames[1]!, false)
    const endpoint = `/api/projects/${project.id}/publication-composer-draft`
    const base = {
        postTitle: '',
        postContent: 'The same announcement in both draft versions',
        sourceMedia: [],
        publicationTagIds: [],
        publicationTargets: [
            {
                id: randomUUID(),
                channelId: channel.id,
                content: '',
                deliveryMode: 'manual',
                scheduledAt: '',
            },
        ],
        customizedTargetIds: [],
        customizedContentTargetIds: [],
        defaultDeliveryMode: 'manual',
        defaultScheduledAt: '',
        activeContentScopeId: 'shared',
        activePublicationTabId: 'shared',
    }
    const reserved = await page.request.put(endpoint, {
        data: { expectedRevision: 0, expectedUserId: user.id, content: base },
    })
    expect(reserved.status()).toBe(200)
    const { draft } = await reserved.json()
    const local = {
        ...base,
        publicationTagIds: [tagIds[1]!],
        sourceMedia: [
            { assetId: first, accessibilityText: 'Local portrait description' },
            { assetId: second, accessibilityText: '' },
        ],
    }
    const saved = {
        ...base,
        publicationTagIds: [tagIds[0]!],
        sourceMedia: [
            { assetId: second, accessibilityText: 'Saved diagram description' },
            { assetId: first, accessibilityText: 'Saved portrait description' },
        ],
    }
    // The browser knows the previous revision while a competing writer saves another one.
    const changed = await page.request.put(endpoint, {
        data: {
            expectedRevision: draft.revision,
            expectedDraftId: draft.id,
            expectedUserId: user.id,
            content: saved,
        },
    })
    expect(changed.status()).toBe(200)
    const key = `postdot:publication-composer:v1:${encodeURIComponent(project.id)}:user:${encodeURIComponent(user.id)}`
    await page.addInitScript(
        ({ key, recovery }) => {
            sessionStorage.setItem(key, JSON.stringify(recovery))
        },
        {
            key,
            recovery: {
                ...local,
                version: 1,
                savedAt: Date.now(),
                serverDraftId: draft.id,
                serverDraftRevision: draft.revision,
            },
        }
    )
    return {
        projectId: project.id as string,
        endpoint,
        path: `/dashboard/projects/${project.id}/publications/new`,
        key,
        local,
        saved,
        first,
        second,
        filenames,
        tagIds,
    }
}

for (const [locale, copy, theme, choice] of [
    ['en', en, 'dark', 'local'],
    ['fr', fr, 'light', 'saved'],
    ['de', de, 'light', 'local'],
    ['es', es, 'dark', 'saved'],
] as const) {
    test(`compares tag identities, media order and version accessibility text in ${locale}`, async ({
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
        const data = await setupIdentityComparison(page)
        await page.goto(data.path)
        const comparison = page.locator('[data-composer-conflict]')
        const local = comparison.getByRole('region', { name: copy.composer_conflict_local })
        const saved = comparison.getByRole('region', { name: copy.composer_conflict_saved })
        await expect(local).toContainText('Maintenance')
        await expect(saved).toContainText(`Release, ${copy.common_archived}`)
        for (const region of [local, saved]) {
            await expect(region).toContainText(data.filenames[0]!)
            await expect(region).toContainText(data.filenames[1]!)
            await expect(region).not.toContainText('Asset default must not replace')
        }
        const localMedia = local.locator('[data-composer-conflict-media]')
        const savedMedia = saved.locator('[data-composer-conflict-media]')
        await expect(localMedia.nth(0)).toContainText('Local portrait description')
        await expect(localMedia.nth(1)).toContainText(copy.composer_conflict_no_accessibility_text)
        await expect(savedMedia.nth(0)).toContainText('Saved diagram description')
        await expect(savedMedia.nth(1)).toContainText('Saved portrait description')
        for (const width of [1440, 820, 390]) {
            await page.setViewportSize({ width, height: 900 })
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
            ).toBe(false)
            expect(await comparison.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(
                false
            )
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, info, `identities-${width}.png`)
        }
        // Optional references distinguish assets even if two files have the same name.
        await localMedia.nth(0).getByText(copy.composer_conflict_reference, { exact: true }).click()
        await expect(localMedia.nth(0)).toContainText(data.first)
        const downloading = page.waitForEvent('download')
        await comparison.getByRole('button', { name: copy.composer_conflict_download }).click()
        const download = await downloading
        const versions = JSON.parse(await readFile((await download.path())!, 'utf8'))
        expect(versions.local).toEqual(data.local)
        expect(versions.saved).toEqual(data.saved)
        await comparison
            .getByRole('button', {
                name:
                    choice === 'local'
                        ? copy.composer_conflict_replace
                        : copy.composer_conflict_use_saved,
            })
            .click()
        await expect(comparison).toHaveCount(0)
        const expected = choice === 'local' ? data.local : data.saved
        await expect
            .poll(async () => {
                const value = await page.evaluate(key => sessionStorage.getItem(key), data.key)
                return value ? JSON.parse(value).sourceMedia : null
            })
            .toEqual(expected.sourceMedia)
        await expect
            .poll(async () => (await (await page.request.get(data.endpoint)).json()).draft.content)
            .toEqual(expected)
    })
}

test('unavailable names preserve references and retry details without refreshing or writing drafts', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const data = await setupIdentityComparison(page)
    const projectPath = `/api/projects/${data.projectId}`
    // Replaying the setup events can restore both names without a click. Only the
    // manual retry should be able to restore them in this scenario.
    await page.route(
        url => url.pathname === `${projectPath}/events`,
        route => route.fulfill({ status: 204 })
    )
    const mediaMatcher = (url: URL) => url.pathname === `${projectPath}/media/${data.first}`
    const tagMatcher = (url: URL) => url.pathname === `${projectPath}/tags`
    const initialMedia = Promise.withResolvers<void>()
    const retryMedia = Promise.withResolvers<void>()
    let failing = true
    await page.route(mediaMatcher, async route => {
        if (!failing) {
            await retryMedia.promise
            return route.continue()
        }
        await initialMedia.promise
        await route.fulfill({
            status: 404,
            json: { error: { code: 'not_found', message: 'Unavailable asset' } },
        })
    })
    await page.route(tagMatcher, route =>
        failing
            ? route.fulfill({
                  status: 503,
                  json: { error: { code: 'unavailable', message: 'Temporary failure' } },
              })
            : route.continue()
    )
    let reads = 0
    let writes = 0
    page.on('request', request => {
        if (new URL(request.url()).pathname !== data.endpoint) return
        if (request.method() === 'GET') reads++
        else writes++
    })
    await page.goto(data.path)
    const comparison = page.locator('[data-composer-conflict]')
    const local = comparison.getByRole('region', { name: en.composer_conflict_local })
    await expect(local).toContainText(data.first)
    await expect(local).toContainText(data.tagIds[1]!)
    await expect(local).toContainText('Local portrait description')
    await expect(
        comparison.getByRole('button', { name: en.composer_conflict_use_saved })
    ).toBeEnabled()
    initialMedia.resolve()
    await expect(local).toContainText(en.composer_conflict_media_unavailable)
    const retry = comparison.getByRole('button', { name: en.composer_conflict_retry_details })
    await expect(retry).toBeEnabled()
    expect(writes).toBe(0)
    const before = reads
    await expect(local).toContainText(data.tagIds[1]!)
    failing = false
    await retry.click()
    try {
        await expect(local).toContainText('Maintenance')
        await expect(retry).toBeDisabled()
        await expect(local).toContainText(data.first)
        await expect(local).toContainText('Local portrait description')
    } finally {
        retryMedia.resolve()
    }
    await expect(retry).toBeEnabled()
    await expect(local).toContainText(data.filenames[0]!)
    await expect(local).toContainText('Local portrait description')
    expect(reads).toBe(before)
    expect(writes).toBe(0)
    await expect(comparison.getByText(en.composer_conflict_details_unavailable)).toHaveCount(0)
    const recovery = await page.evaluate(key => sessionStorage.getItem(key), data.key)
    expect(JSON.parse(recovery!)).toMatchObject(data.local)
    expect((await (await page.request.get(data.endpoint)).json()).draft.content).toEqual(data.saved)
})

// Folded from composer-save-retry.spec.ts.
const unavailable = {
    status: 503,
    json: { error: { code: 'unavailable', message: 'Temporary failure' } },
}

async function setupRetryScenario(page: Page) {
    await authenticateAsAdmin(page)
    const made = await page.request.post('/api/projects', { data: { name: 'Retry desk' } })
    expect(made.status()).toBe(201)
    const { project } = await made.json()
    expect(
        (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: 'Community bulletin' },
            })
        ).status()
    ).toBe(201)
    const path = `/dashboard/projects/${project.id}/publications/new`
    const endpoint = `/api/projects/${project.id}/publication-composer-draft`
    await page.goto(path)
    await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
    return { endpoint, matcher: `**${endpoint}*`, project, path }
}

function nextWrite(page: Page, endpoint: string, method = 'PUT') {
    return page.waitForResponse(
        response =>
            new URL(response.url()).pathname === endpoint && response.request().method() === method
    )
}

for (const [locale, copy, theme] of [
    ['en', en, 'light'],
    ['fr', fr, 'dark'],
    ['de', de, 'light'],
    ['es', es, 'dark'],
] as const) {
    test(`retries the current composition once without creating a post in ${locale}`, async ({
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
        const { endpoint, matcher, project, path } = await setupRetryScenario(page)
        const editor = page.getByRole('textbox', {
            name: copy.publication_new_source_content,
            exact: true,
        })
        let writes = 0
        let creations = 0
        page.on('request', request => {
            const pathname = new URL(request.url()).pathname
            if (pathname === endpoint && request.method() === 'PUT') writes++
            if (pathname === `/api/projects/${project.id}/posts` && request.method() === 'POST')
                creations++
        })
        let retryGate: Promise<void> | undefined
        await page.route(matcher, async route => {
            if (route.request().method() !== 'PUT') return route.continue()
            await retryGate
            await route.fulfill(unavailable)
        })
        await editor.fill('Original unsaved composition')
        const feedback = page.locator('[data-composer-autosave-error]')
        await expect(feedback).toContainText(copy.publication_new_autosave_unavailable)
        await expect(feedback.getByRole('button', { name: copy.common_retry })).toBeVisible()
        for (const width of [1440, 820, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await feedback.scrollIntoViewIfNeeded()
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
            ).toBe(false)
            await captureEvidenceScreenshot(page, info, `save-error-${width}.png`)
        }
        expect(writes).toBe(1)
        let releaseRetry: () => void = () => {}
        retryGate = new Promise<void>(resolve => {
            releaseRetry = resolve
        })
        const failedAgain = nextWrite(page, endpoint)
        const retryStarted = page.waitForRequest(
            request => new URL(request.url()).pathname === endpoint && request.method() === 'PUT'
        )
        const retry = feedback.getByRole('button', { name: copy.common_retry })
        await retry.click()
        try {
            await retryStarted
            await expect(retry).toBeDisabled()
            await expect(retry).toBeFocused()
            await retry.press('Enter')
            expect(writes).toBe(2)
        } finally {
            releaseRetry()
        }
        expect((await failedAgain).status()).toBe(503)
        await expect(feedback).toBeVisible()
        await expect(retry).toBeEnabled()
        await expect(retry).toBeFocused()
        expect(writes).toBe(2)
        await page.unroute(matcher)

        // A retry must cancel the pending debounce and use the latest editing state.
        await editor.fill('Latest composition before explicit retry')
        const saved = nextWrite(page, endpoint)
        await feedback.getByRole('button', { name: copy.common_retry }).click()
        expect((await saved).ok()).toBe(true)
        await expect(feedback).toHaveCount(0)
        await expect(
            page.getByText(copy.publication_new_autosave_saved, { exact: true })
        ).toBeVisible()
        expect((await (await page.request.get(endpoint)).json()).draft.content.postContent).toBe(
            'Latest composition before explicit retry'
        )
        expect(creations).toBe(0)
        await expect(page).toHaveURL(path)

        // Failed creation uses readable shared error colours in both themes.
        await page.route(`**/api/projects/${project.id}/posts`, route => route.fulfill(unavailable))
        await page
            .getByRole('button', { name: copy.publication_new_create_draft, exact: true })
            .click()
        const alert = page
            .getByRole('alert')
            .filter({ hasText: copy.publication_new_action_failed })
        await expect(alert).toBeVisible()
        for (const width of [1440, 820, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await alert.scrollIntoViewIfNeeded()
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            await captureEvidenceScreenshot(page, info, `creation-error-${width}.png`)
        }
        // Reopening restores the composition whose retry succeeded (ADR-103 §6).
        await page.reload()
        await expect(page.locator('[data-new-publication-restored]')).toBeVisible()
        expect(writes).toBe(3)
        expect(creations).toBe(1)
    })
}

test('a retry discovers an accepted write with a lost response as a conflict', async ({ page }) => {
    const { endpoint, matcher } = await setupRetryScenario(page)
    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    await page.route(matcher, async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        expect((await route.fetch()).ok()).toBe(true)
        await route.fulfill(unavailable)
    })
    await editor.fill('Keep this local composition after the lost acknowledgement')
    const feedback = page.locator('[data-composer-autosave-error]')
    await expect(feedback).toBeVisible()
    await page.unroute(matcher)
    const refused = nextWrite(page, endpoint)
    await feedback.getByRole('button', { name: en.common_retry }).click()
    expect((await refused).status()).toBe(409)
    await expect(feedback).toHaveCount(0)
    await expect(page.getByText(en.composer_conflict_notice, { exact: true })).toBeVisible()
    await expect(editor).toHaveText('Keep this local composition after the lost acknowledgement')
    await expect(page.getByRole('button', { name: en.publication_new_create_draft })).toBeDisabled()
})

for (const refusal of ['session', 'account'] as const) {
    test(`a retry pauses after ${refusal === 'session' ? 'a session' : 'an account'} refusal and preserves local recovery`, async ({
        page,
    }) => {
        const { matcher, project } = await setupRetryScenario(page)
        const editor = page.getByRole('textbox', { name: 'Content', exact: true })
        await page.route(matcher, route =>
            route.request().method() === 'PUT' ? route.fulfill(unavailable) : route.continue()
        )
        const text = 'Keep the author copy after retry is refused'
        await editor.fill(text)
        const feedback = page.locator('[data-composer-autosave-error]')
        await expect(feedback).toBeVisible()
        await page.unroute(matcher)
        await page.route(matcher, route =>
            route.request().method() === 'PUT'
                ? route.fulfill({
                      status: refusal === 'session' ? 401 : 409,
                      json: {
                          error: {
                              code: refusal === 'session' ? 'unauthorized' : 'account_changed',
                              message: 'The author session changed',
                          },
                      },
                  })
                : route.continue()
        )
        await feedback.getByRole('button', { name: en.common_retry }).click()
        await expect(
            page.getByText(
                refusal === 'session'
                    ? en.composer_session_ended_title
                    : en.composer_account_changed_title,
                { exact: true }
            )
        ).toBeVisible()
        await expect(feedback).toHaveCount(0)
        await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('inert', '')
        expect(
            await page.evaluate(id => {
                const prefix = `postdot:publication-composer:v1:${encodeURIComponent(id)}:user:`
                const key = Object.keys(sessionStorage).find(key => key.startsWith(prefix))
                return key === undefined ? null : sessionStorage.getItem(key)
            }, project.id)
        ).toContain(text)
    })
}

test('retrying an empty composition repeats guarded deletion instead of recreating a draft', async ({
    page,
}) => {
    const { endpoint, matcher } = await setupRetryScenario(page)
    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    const saved = nextWrite(page, endpoint)
    await editor.fill('This composition will be cleared')
    expect((await saved).ok()).toBe(true)
    await page.route(matcher, route =>
        route.request().method() === 'DELETE' ? route.fulfill(unavailable) : route.continue()
    )
    await editor.fill('')
    const feedback = page.locator('[data-composer-autosave-error]')
    await expect(feedback).toBeVisible()
    await page.unroute(matcher)
    const deleted = nextWrite(page, endpoint, 'DELETE')
    await feedback.getByRole('button', { name: en.common_retry }).click()
    expect((await deleted).ok()).toBe(true)
    await expect(feedback).toHaveCount(0)
    await expect(editor).toBeEmpty()
    expect((await (await page.request.get(endpoint)).json()).draft).toBeNull()
})
