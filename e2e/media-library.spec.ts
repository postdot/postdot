import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import { switchTheme } from './locale'
import AxeBuilder from './support/accessibility'

// The media library around a chosen file: a failed upload reported outside the grid and the
// composer picker, and a photo cropped to a square with a straightened horizon and saved as new
// media.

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

// UX-690: the crop editor runs on the zriz engine. Saving still creates a new media item, and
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
    await expect(editor.getByRole('radio', { name: 'Original', exact: true })).toHaveAttribute(
        'aria-checked',
        'true'
    )
    // Nothing changed yet, so there is nothing to reset.
    await expect(editor.getByRole('button', { name: 'Reset', exact: true })).toBeHidden()

    await editor.getByRole('radio', { name: '1:1', exact: true }).click()
    const dial = editor.getByRole('slider', { name: 'Straighten' })
    await dial.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(dial).not.toHaveAttribute('aria-valuenow', '0')
    await expect(editor.getByRole('button', { name: 'Reset', exact: true })).toBeVisible()

    await editor.getByRole('button', { name: 'Save as new media', exact: true }).click()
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
