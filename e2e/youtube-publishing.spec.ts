import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { renderCatalogMessage } from './support/catalog'
import { openChannelOption } from './support/post-editor'

async function createVideoProject(page: Page) {
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Video editor',
            email: `video-${randomUUID()}@postdot.local`,
            password: 'video-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const response = await page.request.post('/api/projects', {
        data: { name: 'Video releases' },
    })
    expect(response.status()).toBe(201)
    const { project } = (await response.json()) as { project: { id: string } }
    return {
        api: `/api/projects/${project.id}`,
        studio: `/dashboard/projects/${project.id}`,
    }
}

test('configures a YouTube application and returns to the channel after Google authorization is declined', async ({
    page,
}) => {
    const { api, studio } = await createVideoProject(page)
    const clientId = 'synthetic-youtube-client'
    await page.goto('/dashboard/settings/provider-applications?projectId=none')
    await page.getByRole('button', { name: en.provider_apps_new, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: 'YouTube', exact: true }).click()
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
    await dialog.getByLabel(en.provider_apps_name, { exact: true }).fill('Google video project')
    await dialog.getByLabel(en.provider_apps_client_id, { exact: true }).fill(clientId)
    await dialog
        .getByLabel(en.provider_apps_client_secret, { exact: true })
        .fill('synthetic-youtube-secret')
    const callback = dialog.getByLabel(en.provider_apps_callback_uri, { exact: true })
    await expect(callback).toHaveAttribute('readonly', '')
    const callbackUri = await callback.inputValue()
    expect(new URL(callbackUri).pathname).toBe('/api/oauth/youtube/callback')
    await dialog.getByRole('button', { name: en.common_continue, exact: true }).click()
    const saved = page.waitForResponse(
        response =>
            response.url().endsWith('/api/settings/provider-applications') &&
            response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: en.provider_apps_create, exact: true }).click()
    const applicationResponse = await saved
    expect(applicationResponse.status()).toBe(201)
    const { application } = await applicationResponse.json()
    expect(application).toMatchObject({ providerId: 'youtube', clientId, hasClientSecret: true })
    expect(application).not.toHaveProperty('clientSecret')

    await page.goto(`${studio}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    await page.getByRole('radio', { name: 'YouTube', exact: true }).click()
    await page.getByLabel(en.channel_name, { exact: true }).fill('Video releases')
    const channelCreated = page.waitForResponse(
        response =>
            response.url().endsWith(`${api}/channels`) && response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    const channelResponse = await channelCreated
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const row = page.locator(`#publisher-connection-${channel.id}`)

    const studioOrigin = new URL(page.url()).origin
    await page.route('https://accounts.google.com/o/oauth2/v2/auth?**', async route => {
        const request = new URL(route.request().url())
        expect(request.searchParams.get('client_id')).toBe(clientId)
        expect(request.searchParams.get('redirect_uri')).toBe(callbackUri)
        expect(request.searchParams.get('code_challenge_method')).toBe('S256')
        expect(request.searchParams.get('access_type')).toBe('offline')
        const state = request.searchParams.get('state')
        expect(state).toBeTruthy()
        // Use the harness's browser origin so its proxy delivers the real Postdot callback.
        const denial = new URL(new URL(callbackUri).pathname, studioOrigin)
        denial.searchParams.set('state', state!)
        denial.searchParams.set('error', 'access_denied')
        await route.fulfill({ status: 303, headers: { location: denial.href } })
    })
    const connect = row.getByRole('button', { name: 'Connect YouTube', exact: true })
    await connect.click()
    await expect(page.getByRole('alert')).toContainText(
        en.publisher_callback_authorization_denied_title
    )
    await expect(connect).toBeEnabled()
})

test('keeps retention explicit and requires YouTube approval again when visibility changes', async ({
    page,
}) => {
    const { api, studio } = await createVideoProject(page)
    const channelResponse = await page.request.post(`${api}/channels`, {
        data: { name: 'Video channel', profile: 'youtube' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const video = await readFile(
        new URL('../packages/db/src/fixtures/video-h264.mp4', import.meta.url)
    )
    const filename = 'release-video.mp4'
    const reserved = await page.request.post(`${api}/media/uploads`, {
        data: { originalFilename: filename, contentType: 'video/mp4', expectedSize: video.length },
    })
    expect(reserved.status()).toBe(201)
    const { upload } = await reserved.json()
    const uploadPath = `${api}/media/uploads/${upload.intentId}`
    expect((await page.request.put(uploadPath, { data: video })).status()).toBe(200)
    const finalized = await page.request.post(`${uploadPath}/finalize`)
    expect(finalized.status()).toBe(200)
    const { media } = await finalized.json()
    const assetId = media.asset.id

    async function openVideoRetention() {
        const card = page.getByRole('article').filter({ hasText: filename })
        await card.locator('[data-media-asset-actions="true"]').click()
        await page.getByRole('menuitem', { name: en.media_info_action, exact: true }).click()
        return page.getByRole('switch', { name: en.media_video_retention_temporary, exact: true })
    }

    await page.goto(`${studio}/media`)
    const retention = await openVideoRetention()
    await expect(retention).not.toBeChecked()
    await page.goto(`${studio}/settings`)
    const settings = page.getByRole('region', { name: en.project_video_retention_title })
    const projectRetention = settings.getByRole('switch', {
        name: en.project_video_retention_toggle,
    })
    await expect(projectRetention).not.toBeChecked()
    await projectRetention.click()
    const retentionDays = settings.getByRole('spinbutton', {
        name: en.project_video_retention_days,
    })
    await retentionDays.fill('2')
    // No Save button: the days field applies on blur like the switch applies on toggle.
    await retentionDays.press('Tab')
    await expect(settings.getByRole('status')).toHaveText(en.project_video_retention_saved)

    await page.goto(`${studio}/media`)
    await expect(await openVideoRetention()).toBeChecked()
    await expect(page.locator('[data-video-retention-notice]')).toHaveText(
        renderCatalogMessage(en.media_video_retention_scheduled, 'en', { days: 2 })
    )
    await page.getByRole('button', { name: en.media_video_retention_cancel, exact: true }).click()
    await expect(retention).not.toBeChecked()
    await page.reload()
    await expect(await openVideoRetention()).not.toBeChecked()

    const created = await page.request.post(`${api}/posts`, {
        data: {
            title: 'Release video',
            sourceContent: { headline: 'Release video', media: [{ assetId }] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        title: 'Release video',
                        media: [{ assetId }],
                        privacy: 'private',
                        madeForKids: false,
                        containsSyntheticMedia: false,
                    },
                },
            ],
        },
    })
    expect(created.status()).toBe(201)
    const { publications } = await created.json()
    const publicationId = publications[0].id
    const editorPath = `${api}/publications/${publicationId}/editor`
    async function draft() {
        const response = await page.request.get(editorPath)
        expect(response.status()).toBe(200)
        return (await response.json()).editor.draft
    }
    await page.goto(`${studio}/publications/${publicationId}`)
    const agreement = await openChannelOption(page, '/agreeToYouTubeUploadTerms')
    const confirmation = agreement.getByRole('checkbox', {
        name: en.youtube_consent_accept,
        exact: true,
    })
    await expect(confirmation).not.toBeChecked()
    await confirmation.check()
    await expect(confirmation).toBeChecked()
    await expect.poll(async () => (await draft()).validationIssues).toEqual([])

    await page.keyboard.press('Escape')
    const options = await openChannelOption(page, '/privacy')
    await options.getByRole('combobox', { name: en.youtube_video_visibility, exact: true }).click()
    await page.getByRole('option', { name: en.youtube_unlisted, exact: true }).click()
    await page.keyboard.press('Escape')
    await openChannelOption(page, '/agreeToYouTubeUploadTerms')
    await expect(confirmation).not.toBeChecked()
    await expect
        .poll(async () => (await draft()).validationIssues)
        .toEqual(
            expect.arrayContaining([
                expect.objectContaining({ code: 'youtube.upload_consent_required' }),
            ])
        )
    await confirmation.check()
    await expect.poll(async () => (await draft()).validationIssues).toEqual([])
    await page.reload()
    await openChannelOption(page, '/agreeToYouTubeUploadTerms')
    await expect(confirmation).toBeChecked()
    expect((await draft()).content.privacy).toBe('unlisted')
})
