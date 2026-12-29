import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { accounts } from './composer-account-fixture'
import { switchTheme } from './locale'
import { file, waitForStoredUpload } from './media-upload-fixture'
import AxeBuilder from './support/accessibility'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { fromStudio } from './support/origin'

// The media library around a chosen file: a failed upload reported outside the grid and the
// composer picker, a photo cropped to a square with a straightened horizon and saved as new
// media, and the recovery paths a lost finalization, a cancelled response, an abandoned
// navigation or another author's failure takes.

async function createSampleImageBytes(page: Page, startColor: string, endColor: string) {
    return Buffer.from(
        await page.evaluate(
            async ({ from, to }) => {
                const canvas = new OffscreenCanvas(960, 720)
                const context = canvas.getContext('2d')!
                const gradient = context.createLinearGradient(0, 0, 960, 720)
                gradient.addColorStop(0, from)
                gradient.addColorStop(1, to)
                context.fillStyle = gradient
                context.fillRect(0, 0, 960, 720)
                const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
                return [...new Uint8Array(await blob.arrayBuffer())]
            },
            { from: startColor, to: endColor }
        )
    )
}

async function uploadMediaViaApi(
    page: Page,
    projectId: string,
    filename: string,
    contentType: string,
    bytes: Buffer
) {
    const reserve = await page.request.post(`/api/projects/${projectId}/media/uploads`, {
        data: {
            originalFilename: filename,
            contentType,
            expectedSize: bytes.length,
        },
    })
    expect(reserve.status()).toBe(201)
    const { upload: intent } = (await reserve.json()) as { upload: { intentId: string } }
    const put = await page.request.put(
        `/api/projects/${projectId}/media/uploads/${intent.intentId}`,
        { data: bytes }
    )
    expect(put.status()).toBe(200)
    const finalized = await page.request.post(
        `/api/projects/${projectId}/media/uploads/${intent.intentId}/finalize`
    )
    expect(finalized.status()).toBe(200)
    return (await finalized.json()) as {
        status: 'ready' | 'failed'
        media: {
            asset: {
                id: string
                state: string
                failureCode: string | null
                failureMessage: string | null
            }
        }
    }
}

test('shows failed uploads in a compact notice outside the media grid and composer picker', async ({
    page,
}) => {
    test.setTimeout(90_000)

    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Media reviewer',
            email: `failed-media-${randomUUID()}@example.test`,
            password: 'failed-media-password',
        },
    })
    expect(signup.status()).toBe(200)

    const createdProject = await page.request.post('/api/projects', {
        data: { name: 'Failed uploads studio' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = (await createdProject.json()) as { project: { id: string } }

    const createdChannel = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Manual desk' },
    })
    expect(createdChannel.status()).toBe(201)

    await page.goto('/')

    const firstReadyBytes = await createSampleImageBytes(page, '#f2b880', '#2457d6')
    const secondReadyBytes = await createSampleImageBytes(page, '#84d2c5', '#3b5249')
    const readyFirst = await uploadMediaViaApi(
        page,
        project.id,
        'studio-cover.jpg',
        'image/jpeg',
        firstReadyBytes
    )
    const readySecond = await uploadMediaViaApi(
        page,
        project.id,
        'campaign-still.jpg',
        'image/jpeg',
        secondReadyBytes
    )
    expect(readyFirst.status).toBe('ready')
    expect(readySecond.status).toBe('ready')

    const failedFilenames = [
        'corrupt-clip.png',
        'broken-notes.png',
        'bad-frame.png',
        'fourth-broken.png',
    ]
    const rawFailureMessages: string[] = []
    for (const filename of failedFilenames) {
        const result = await uploadMediaViaApi(
            page,
            project.id,
            filename,
            'image/png',
            Buffer.from('not-a-valid-image-payload')
        )
        expect(result.status).toBe('failed')
        expect(result.media.asset.state).toBe('failed')
        if (result.media.asset.failureMessage) {
            rawFailureMessages.push(result.media.asset.failureMessage)
        }
    }

    await page.goto(`/dashboard/projects/${project.id}/media`)

    const cards = page.locator('article[data-media-card-layout]')
    await expect(cards).toHaveCount(2)
    await expect(cards.filter({ hasText: 'studio-cover.jpg' })).toHaveCount(1)
    await expect(cards.filter({ hasText: 'campaign-still.jpg' })).toHaveCount(1)
    for (const filename of failedFilenames) {
        await expect(cards.filter({ hasText: filename })).toHaveCount(0)
    }

    const notice = page.locator('[data-media-failed-uploads-notice="true"]')
    await expect(notice).toBeVisible()
    await expect(notice.locator('[data-media-failed-upload-item]')).toHaveCount(3)
    await expect(notice).toContainText('4 failed uploads')
    await expect(notice).toContainText('Unsupported file type')
    for (const rawMessage of rawFailureMessages) {
        await expect(notice).not.toContainText(rawMessage)
    }

    const toggle = notice.locator('[data-media-failed-toggle="true"]')
    await expect(toggle).toHaveText('Show 1 more')

    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await switchTheme(page, 'dark')
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(notice).toBeVisible()
    const horizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(horizontalOverflow).toBeLessThanOrEqual(0)

    await page.setViewportSize({ width: 1280, height: 800 })
    await switchTheme(page, 'light')
    await expect(page.locator('html')).toHaveClass(/\blight\b/)

    await toggle.click()
    await expect(notice.locator('[data-media-failed-upload-item]')).toHaveCount(4)
    await expect(toggle).toHaveText('Show fewer')
    for (const filename of failedFilenames) {
        await expect(notice).toContainText(filename)
    }

    await page.goto(`/dashboard/projects/${project.id}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    await page.getByRole('button', { name: 'Add media', exact: true }).click()

    const attachmentDialog = page.locator('[data-media-library="true"]')
    await expect(attachmentDialog).toBeVisible()
    const pickerCards = attachmentDialog.locator('article[data-media-card-layout]')
    await expect(pickerCards).toHaveCount(2)
    for (const filename of failedFilenames) {
        await expect(attachmentDialog).not.toContainText(filename)
    }
    // P13: the picker is a dense grid with a search, not a second copy of the library's own
    // filters, sorting and view modes.
    await expect(attachmentDialog.getByRole('searchbox')).toBeVisible()
    await expect(attachmentDialog.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(attachmentDialog.locator('[data-media-view-controls="true"]')).toHaveCount(0)
    const pickerColumns = await attachmentDialog
        .locator('[data-media-library-view="grid"]')
        .evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)
    expect(pickerColumns).toBeGreaterThanOrEqual(3)
    await attachmentDialog.getByRole('button', { name: 'Done', exact: true }).click()

    await page.goto(`/dashboard/projects/${project.id}/media`)
    await expect(notice).toBeVisible()

    for (let remaining = 4; remaining > 0; remaining--) {
        const removeButton = notice.locator('[data-media-failed-remove="true"]').first()
        await removeButton.click()
        if (remaining > 1) {
            await expect(notice).toContainText(
                remaining - 1 === 1 ? '1 failed upload' : `${remaining - 1} failed uploads`
            )
        }
    }

    await expect(notice).toHaveCount(0)
    await expect(cards).toHaveCount(2)

    await page.reload()
    await expect(cards).toHaveCount(2)
    await expect(notice).toHaveCount(0)
})

// Folded from media-image-editor.spec.ts.

// UX-690: the crop is part of the image editor. Saving still creates a new media item, and
// the chosen ratio is the ratio of the saved file.
test('crops a photo to a square, straightens it and saves it as new media', async ({ page }) => {
    test.setTimeout(60_000)
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Image editor',
                    email: `crop-${randomUUID()}@example.test`,
                    password: 'image-editor-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Crop desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    // A landscape photo stand-in, so a square crop visibly changes the shape.
    const bytes = Buffer.from(
        await page.evaluate(async () => {
            const canvas = new OffscreenCanvas(1200, 800)
            const context = canvas.getContext('2d')!
            const gradient = context.createLinearGradient(0, 0, 1200, 800)
            gradient.addColorStop(0, '#f2b880')
            gradient.addColorStop(1, '#2457d6')
            context.fillStyle = gradient
            context.fillRect(0, 0, 1200, 800)
            context.fillStyle = '#ffffff'
            context.beginPath()
            context.arc(600, 400, 180, 0, Math.PI * 2)
            context.fill()
            const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
            return [...new Uint8Array(await blob.arrayBuffer())]
        })
    )
    const upload = await page.request.post(`/api/projects/${project.id}/media/uploads`, {
        data: {
            originalFilename: 'landscape.jpg',
            contentType: 'image/jpeg',
            expectedSize: bytes.length,
        },
    })
    expect(upload.status()).toBe(201)
    const { upload: intent } = await upload.json()
    await page.request.put(`/api/projects/${project.id}/media/uploads/${intent.intentId}`, {
        data: bytes,
    })
    expect(
        (
            await page.request.post(
                `/api/projects/${project.id}/media/uploads/${intent.intentId}/finalize`
            )
        ).status()
    ).toBe(200)

    await page.goto(`/dashboard/projects/${project.id}/media`)
    await page.locator('[data-media-asset-actions="true"]').first().click()
    await page.getByRole('menuitem', { name: 'Edit image' }).click()
    const editor = page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .filter({ hasText: 'landscape.jpg' })
    await openCrop(editor)
    await expect(ratio(editor, 'Free')).toHaveAttribute('aria-pressed', 'true')
    // Nothing changed yet, so there is nothing to reset.
    await expect(editor.getByRole('button', { name: 'Reset', exact: true })).toBeDisabled()

    await ratio(editor, 'Square').click()
    const dial = editor.getByRole('slider', { name: 'Straighten' })
    await dial.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(dial).not.toHaveAttribute('aria-valuenow', '0')
    await expect(editor.getByRole('button', { name: 'Reset', exact: true })).toBeEnabled()

    await editor.getByRole('button', { name: 'Apply', exact: true }).click()
    await editor.getByRole('button', { name: 'Export', exact: true }).click()
    await expect(editor).toHaveCount(0)

    await expect
        .poll(async () => {
            const response = await page.request.get(`/api/projects/${project.id}/media`)
            const { media } = (await response.json()) as {
                media: {
                    asset: { originalFilename: string }
                    representations: {
                        kind: string
                        width: number | null
                        height: number | null
                        detectedContentType: string | null
                    }[]
                }[]
            }
            const edited = media.find(
                item => item.asset.originalFilename === 'landscape-edited.jpg'
            )
            const original = edited?.representations.find(item => item.kind === 'original')
            return original
                ? {
                      square: original.width === original.height,
                      type: original.detectedContentType,
                  }
                : null
        })
        .toEqual({ square: true, type: 'image/jpeg' })
})

// The image editor around the Edit image entry: a crop applied and then abandoned creates no
// media, and a saved PNG composition reopens in the editor with its state.

async function createPngPhotoBytes(page: Page) {
    return Buffer.from(
        await page.evaluate(async () => {
            const canvas = new OffscreenCanvas(1200, 800)
            const context = canvas.getContext('2d')!
            const gradient = context.createLinearGradient(0, 0, 1200, 800)
            gradient.addColorStop(0, '#f2b880')
            gradient.addColorStop(1, '#2457d6')
            context.fillStyle = gradient
            context.fillRect(0, 0, 1200, 800)
            context.fillStyle = '#ffffff'
            context.beginPath()
            context.arc(600, 400, 180, 0, Math.PI * 2)
            context.fill()
            const blob = await canvas.convertToBlob({ type: 'image/png' })
            return [...new Uint8Array(await blob.arrayBuffer())]
        })
    )
}

async function listProjectMedia(page: Page, projectId: string) {
    const response = await page.request.get(`/api/projects/${projectId}/media`)
    expect(response.status()).toBe(200)
    const { media } = (await response.json()) as {
        media: {
            asset: { id: string; originalFilename: string; editorState: string | null }
            representations: {
                kind: string
                width: number | null
                height: number | null
                detectedContentType: string | null
            }[]
        }[]
    }
    return media
}

async function openImageEditor(page: Page, projectId: string, filename: string) {
    await page.goto(`/dashboard/projects/${projectId}/media`)
    const card = page.locator('article[data-media-card-layout]').filter({ hasText: filename })
    await expect(card).toHaveCount(1)
    await card.locator('[data-media-asset-actions="true"]').click()
    await page.getByRole('menuitem', { name: 'Edit image' }).click()
    const editor = page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .filter({ hasText: filename })
    await expect(editor).toBeVisible()
    return editor
}

function ratio(editor: Locator, name: string) {
    return editor.getByRole('group', { name: 'Crop ratio' }).getByRole('button', { name })
}

async function openCrop(editor: Locator) {
    await editor.getByRole('toolbar').getByRole('button', { name: 'Crop', exact: true }).click()
    await expect(editor.locator('[data-image-crop="true"]')).toBeVisible()
}

async function surfaceHeight(editor: Locator, selector: string) {
    const box = await editor.locator(selector).boundingBox()
    return box?.height ?? 0
}

async function signUpEditorProject(page: Page, label: string, projectName: string) {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: label,
            email: `${label.toLowerCase().replaceAll(' ', '-')}-${randomUUID()}@example.test`,
            password: 'image-editor-password',
        },
    })
    expect(signup.status()).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: projectName } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    return project
}

test('export preserves transparency after hiding the original JPEG', async ({ page }) => {
    const project = await signUpEditorProject(page, 'Transparency', 'Transparent export')
    const source = await uploadMediaViaApi(
        page,
        project.id,
        'sky.jpg',
        'image/jpeg',
        await createSampleImageBytes(page, '#336699', '#abcdef')
    )
    const editor = await openImageEditor(page, project.id, 'sky.jpg')
    await editor.getByRole('button', { name: /^Hide, / }).click()
    await editor.getByRole('button', { name: en.image_export_label, exact: true }).click()
    await expect(editor).toBeHidden()
    const files = await listProjectMedia(page, project.id)
    const saved = files.find(item => item.asset.id !== source.media.asset.id)!
    const alpha = await page.evaluate(async url => {
        const image = await createImageBitmap(await (await fetch(url)).blob())
        const context = new OffscreenCanvas(1, 1).getContext('2d')!
        context.drawImage(image, 0, 0)
        return context.getImageData(0, 0, 1, 1).data[3]
    }, `/api/projects/${project.id}/media/${saved.asset.id}/content`)
    expect(alpha).toBe(0)
})

test('asks before dropping a crop and leaves without creating media', async ({ page }, info) => {
    test.setTimeout(90_000)

    const project = await signUpEditorProject(page, 'Crop cancel', 'Editor cancel desk')
    const uploaded = await uploadMediaViaApi(
        page,
        project.id,
        'cancel-photo.png',
        'image/png',
        await createPngPhotoBytes(page)
    )
    expect(uploaded.status).toBe('ready')

    const editor = await openImageEditor(page, project.id, 'cancel-photo.png')
    await openCrop(editor)
    await expect
        .poll(() => surfaceHeight(editor, '[data-image-crop="true"]'))
        .toBeGreaterThanOrEqual(160)
    await captureEvidenceScreenshot(page, info, 'image-editor-crop-desktop.png')

    const square = ratio(editor, 'Square')
    await square.click()
    await expect(square).toHaveAttribute('aria-pressed', 'true')

    await editor.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(editor.locator('[data-image-canvas="true"]')).toBeVisible()

    await editor.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(editor).toBeVisible()
    await editor.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click()
    await expect(editor).toHaveCount(0)

    const media = await listProjectMedia(page, project.id)
    expect(media.map(item => item.asset.originalFilename)).toEqual(['cancel-photo.png'])
})

test('saves a cropped PNG composition and reopens it in the editor', async ({ page }, info) => {
    test.setTimeout(120_000)

    const project = await signUpEditorProject(page, 'Composition saver', 'Composition desk')
    const uploaded = await uploadMediaViaApi(
        page,
        project.id,
        'poster.png',
        'image/png',
        await createPngPhotoBytes(page)
    )
    expect(uploaded.status).toBe('ready')

    const editor = await openImageEditor(page, project.id, 'poster.png')
    await openCrop(editor)
    await expect
        .poll(() => surfaceHeight(editor, '[data-image-crop="true"]'))
        .toBeGreaterThanOrEqual(160)

    const square = ratio(editor, 'Square')
    await square.click()
    await expect(square).toHaveAttribute('aria-pressed', 'true')

    await editor.getByRole('button', { name: 'Apply', exact: true }).click()
    const canvas = editor.locator('[data-image-canvas="true"]')
    await expect(canvas).toBeVisible()
    const save = editor.getByRole('button', { name: 'Export', exact: true })
    await expect(save).toBeEnabled()
    await save.click()
    await expect(editor).toHaveCount(0)

    await expect
        .poll(async () => {
            const media = await listProjectMedia(page, project.id)
            const edited = media.find(item => item.asset.originalFilename === 'poster-edited.png')
            const original = edited?.representations.find(item => item.kind === 'original')
            return original
                ? {
                      type: original.detectedContentType,
                      square:
                          original.width !== null &&
                          original.width > 0 &&
                          original.width === original.height,
                      hasEditorState: Boolean(edited?.asset.editorState),
                  }
                : null
        })
        .toEqual({ type: 'image/png', square: true, hasEditorState: true })

    const reopened = await openImageEditor(page, project.id, 'poster-edited.png')
    const reopenedCanvas = reopened.locator('[data-image-canvas="true"]')
    await expect(reopenedCanvas).toBeVisible()
    await expect(reopened.getByRole('button', { name: 'Export', exact: true })).toBeEnabled()
    await expect(reopened.getByText('The image could not be edited.')).toHaveCount(0)
    await captureEvidenceScreenshot(page, info, 'image-editor-reopened-desktop.png')

    await reopened.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(reopened).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 844 })
    const reopenedMobile = await openImageEditor(page, project.id, 'poster-edited.png')
    const mobileCanvas = reopenedMobile.locator('[data-image-canvas="true"]')
    await expect(mobileCanvas).toBeVisible()
    await expect
        .poll(() => surfaceHeight(reopenedMobile, '[data-image-canvas="true"]'))
        .toBeGreaterThanOrEqual(120)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await captureEvidenceScreenshot(page, info, 'image-editor-reopened-mobile.png')

    await reopenedMobile.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(reopenedMobile).toHaveCount(0)
    const media = await listProjectMedia(page, project.id)
    expect(media.map(item => item.asset.originalFilename).sort()).toEqual([
        'poster-edited.png',
        'poster.png',
    ])
})

// Folded from media-upload-recovery.spec.ts.
for (const [locale, copy, theme] of [
    ['en', en, 'dark'],
    ['fr', fr, 'light'],
] as const) {
    test(`retains a failed file for retry and attaches it once in ${locale}`, async ({
        page,
    }, info) => {
        await page.addInitScript(
            ({ locale, theme }) => {
                localStorage.setItem('PARAGLIDE_LOCALE', locale)
                localStorage.setItem('postdot-theme', theme)
            },
            { locale, theme }
        )
        const data = await accounts(page)
        try {
            await page.goto(data.url)
            await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute(
                'inert',
                ''
            )
            const endpoint = `**/api/projects/${data.project.id}/media/uploads/**`
            let cut = true
            await page.route(endpoint, route =>
                route.request().method() === 'PUT' && cut ? route.abort('failed') : route.continue()
            )
            await page.locator('input[type=file]').setInputFiles(file)
            const retry = page.getByRole('button', {
                name: renderCatalogMessage(copy.media_upload_retry_file, locale, {
                    filename: file.name,
                }),
                exact: true,
            })
            await expect(retry).toBeVisible()
            await page.setViewportSize({ width: 390, height: 844 })
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
            ).toBe(true)
            await captureEvidenceScreenshot(page, info, 'failed-upload-mobile.png')
            cut = false
            await retry.click()
            await expect(
                page.getByRole('button', {
                    name: renderCatalogMessage(copy.media_remove, locale, { filename: file.name }),
                    exact: true,
                })
            ).toBeVisible()
            await expect(retry).toHaveCount(0)
            const listed = await page.request.get(`/api/projects/${data.project.id}/media`)
            expect(listed.status()).toBe(200)
            expect((await listed.json()).media).toHaveLength(1)
        } finally {
            await data.close()
        }
    })
}

test('retries after a lost finalization response without reserving a duplicate', async ({
    page,
}) => {
    const data = await accounts(page)
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        let reservations = 0
        page.on('request', request => {
            if (
                new URL(request.url()).pathname ===
                    `/api/projects/${data.project.id}/media/uploads` &&
                request.method() === 'POST'
            )
                reservations++
        })
        let loseResponse = true
        await page.route(
            `**/api/projects/${data.project.id}/media/uploads/*/finalize`,
            async route => {
                if (!loseResponse) return route.continue()
                loseResponse = false
                const response = await route.fetch()
                expect(response.ok()).toBe(true)
                await route.abort('failed')
            }
        )
        await page.locator('input[type=file]').setInputFiles(file)
        const retry = page.getByRole('button', { name: `Retry upload ${file.name}`, exact: true })
        await expect(retry).toBeVisible()
        await retry.click()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
        expect(reservations).toBe(1)
        expect(
            (await (await page.request.get(`/api/projects/${data.project.id}/media`)).json()).media
        ).toHaveLength(1)
    } finally {
        await data.close()
    }
})

test('cancels a held upload response and ignores its late completion', async ({ page }) => {
    const data = await accounts(page)
    let release: () => void = () => {}
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        const gate = new Promise<void>(resolve => {
            release = resolve
        })
        let stored: () => void = () => {}
        const serverStored = new Promise<void>(resolve => {
            stored = resolve
        })
        let finalizations = 0
        page.on('request', request => {
            if (request.url().endsWith('/finalize')) finalizations++
        })
        await page.route(`**/api/projects/${data.project.id}/media/uploads/**`, async route => {
            if (route.request().method() !== 'PUT') return route.continue()
            const response = await route.fetch()
            expect(response.ok()).toBe(true)
            stored()
            await gate
            try {
                await route.fulfill({ response })
            } catch {
                /* The browser already cancelled this request. */
            }
        })
        const started = page.waitForRequest(
            request => request.method() === 'PUT' && request.url().includes('/media/uploads/')
        )
        await page.locator('input[type=file]').setInputFiles(file)
        await started
        await serverStored
        const cancel = page.getByRole('button', { name: `Cancel upload ${file.name}`, exact: true })
        await expect(cancel).toBeVisible()
        await cancel.click()
        release()
        await expect(page.locator('[data-media-upload-queue]')).toHaveCount(0)
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(0)
        await page.reload()
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        await expect(page.locator('[data-media-upload-recovery]')).toHaveCount(0)
        expect(finalizations).toBe(0)
        const remaining = (
            await (await page.request.get(`/api/projects/${data.project.id}/media`)).json()
        ).media
        expect(remaining).toHaveLength(1)
        expect(remaining[0].asset.state).toBe('stored')
    } finally {
        release()
        await data.close()
    }
})

test('recovers a failed file across navigation only for its original author', async ({ page }) => {
    const data = await accounts(page)
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        let cut = true
        await page.route(`**/api/projects/${data.project.id}/media/uploads/**`, route =>
            route.request().method() === 'PUT' && cut ? route.abort('failed') : route.continue()
        )
        await page.locator('input[type=file]').setInputFiles(file)
        await expect(
            page.getByRole('button', { name: `Retry upload ${file.name}`, exact: true })
        ).toBeVisible()
        await waitForStoredUpload(page, data.owner.id)
        await page.getByRole('link', { name: 'Channels', exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
        await page.getByRole('link', { name: 'New post', exact: true }).click()
        await expect(page.locator('[data-media-upload-recovery]')).toBeVisible()
        await page.request.post('/api/auth/sign-out', { headers: fromStudio })
        await page.request.post('/api/auth/sign-in/email', {
            headers: fromStudio,
            data: { email: data.memberEmail, password: data.password },
        })
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        await expect(page.locator('[data-media-upload-recovery]')).toHaveCount(0)
        await expect(page.locator('[data-media-upload-queue]')).toHaveCount(0)
        await page.request.post('/api/auth/sign-out', { headers: fromStudio })
        await page.request.post('/api/auth/sign-in/email', {
            headers: fromStudio,
            data: { email: data.ownerEmail, password: data.password },
        })
        await page.goto(data.url)
        const recovery = page.locator('[data-media-upload-recovery]')
        await expect(recovery).toBeVisible()
        cut = false
        await recovery.getByRole('button', { name: 'Resume', exact: true }).click()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
        expect(
            (await (await page.request.get(`/api/projects/${data.project.id}/media`)).json()).media
        ).toHaveLength(1)
    } finally {
        await data.close()
    }
})

test('leaving during finalization requires explicit resume and keeps one ready asset', async ({
    page,
}) => {
    const data = await accounts(page)
    let release: () => void = () => {}
    try {
        await page.goto(data.url)
        await expect(page.locator('[data-new-publication-form]')).not.toHaveAttribute('inert', '')
        let committed: () => void = () => {}
        const serverCommitted = new Promise<void>(resolve => {
            committed = resolve
        })
        const responseGate = new Promise<void>(resolve => {
            release = resolve
        })
        let held = true
        await page.route(
            `**/api/projects/${data.project.id}/media/uploads/*/finalize`,
            async route => {
                if (!held) return route.continue()
                held = false
                const response = await route.fetch()
                expect(response.ok()).toBe(true)
                committed()
                await responseGate
                try {
                    await route.fulfill({ response })
                } catch {
                    /* Navigation aborted the old request. */
                }
            }
        )
        await page.locator('input[type=file]').setInputFiles(file)
        await serverCommitted
        await waitForStoredUpload(page, data.owner.id)
        await page.getByRole('link', { name: 'Channels', exact: true }).click()
        await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
        release()
        await page.getByRole('link', { name: 'New post', exact: true }).click()
        const recovery = page.locator('[data-media-upload-recovery]')
        await expect(recovery).toBeVisible()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(0)
        expect((await (await page.request.get(data.endpoint)).json()).draft).toBeNull()
        await recovery.getByRole('button', { name: 'Resume', exact: true }).click()
        await expect(
            page.getByRole('button', { name: `Remove ${file.name}`, exact: true })
        ).toHaveCount(1)
        expect(
            (await (await page.request.get(`/api/projects/${data.project.id}/media`)).json()).media
        ).toHaveLength(1)
    } finally {
        release()
        await data.close()
    }
})
