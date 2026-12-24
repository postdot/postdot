import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { accounts } from './composer-account-fixture'
import { frenchTranslation, openLanguageMenu, switchTheme } from './locale'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { composerText, editActiveChannel, saveButton } from './support/post-editor'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject, openPlanningList } from './support/session'
// Seeded local copies are written in UTC; the project must share that time zone.
test.use({ timezoneId: 'UTC' })

test('keeps publication detail actions aligned with the scheduled lifecycle', async ({
    page,
}, testInfo) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const channelName = `E2E detail destination ${suffix}`

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    await expect(page.locator('[role="dialog"]:not([data-slot="toast"])')).toBeVisible()
    await page.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    await page.getByLabel('Channel name').fill(channelName)
    await page.getByRole('button', { name: 'Content rules', exact: true }).click()
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()

    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page.locator('[data-new-publication-form="true"]')).toHaveAttribute(
        'aria-busy',
        'false'
    )
    await page.getByLabel('Content', { exact: true }).fill('E2E detail lifecycle content')
    const scheduleButton = page.locator('button[name="publication-action"][value="schedule"]')
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().endsWith(`/api/projects/${projectId}/posts`) &&
                response.request().method() === 'POST' &&
                response.ok()
        ),
        scheduleButton.click(),
    ])
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/posts/[^/]+$`))

    await openPlanningList(page)
    const publicationLink = page.locator('a[data-publication-edit-link="true"]').first()
    await expect(publicationLink).toBeVisible()
    await publicationLink.click()

    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/publications/[^/]+$`))
    await expect(page.getByRole('link', { name: 'Planning', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).not.toHaveAttribute(
        'aria-current',
        'page'
    )
    // UX-774: a channel published by hand opens as the platform shows it, with Edit and its
    // next action in view; cancelling is in the channel menu.
    await expect(page.locator('[data-channel-read-view]')).toBeVisible()
    await expect(composerText(page)).toBeHidden()
    await page.locator('[data-channel-active] [data-publication-row-actions]').click()
    await expect(page.locator('[data-publication-action="cancel"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.locator('[data-channel-edit]').click()
    await expect(page.locator('[data-channel-read-view]')).toHaveCount(0)
    // SPEC-013: the publication opens in the shared post editor on its channel tab. The
    // schedule is one labelled field in that channel's settings, the one save action sits in
    // the composer actions, and the editor holds this channel's text.
    const publicationId = new URL(page.url()).pathname.split('/').pop()!
    await page
        .locator(`[data-publication-id="${publicationId}"]`)
        .getByRole('button', { name: /: When and how$/ })
        .click()
    await expect(page.locator(`#deliver-at-${publicationId}`)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(saveButton(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Content', exact: true })).toHaveCount(0)
    await expect(composerText(page)).toBeVisible()
    await expect(composerText(page)).toHaveAccessibleName('Channel content')
    // Studio never exposes JSON: the channel version is edited through its fields only.
    await expect(page.locator('[data-target-advanced], #target-json')).toHaveCount(0)

    // A manual publication can be recorded as soon as it is done, before its time too (ISSUE-220).
    await expect(page.getByRole('button', { name: 'Mark published', exact: true })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('link', { name: 'Back to the list' })).toBeVisible()
    const detailWidth = await page.locator('[data-dashboard-scroll]').evaluate(region => ({
        client: region.clientWidth,
        scroll: region.scrollWidth,
    }))
    expect(detailWidth.scroll).toBeLessThanOrEqual(detailWidth.client)
    await page.setViewportSize({ width: 1280, height: 720 })

    await page.locator('[data-channel-active] [data-publication-row-actions]').click()
    await page.locator('[data-publication-action="cancel"]').click()
    await expect(
        page.getByRole('heading', { name: 'Cancel publication?', exact: true })
    ).toBeVisible()
    await expect(
        page.getByRole('button', { name: 'Cancel publication', exact: true })
    ).toBeVisible()
    await expect(page.locator('[data-publication-cancel-confirm="true"]')).toBeVisible()

    await page.locator('[data-publication-cancel-confirm="true"]').click()
    await expect(page.getByText('1 channel cancelled', { exact: false })).toBeVisible()
    await expect(page.locator('[data-publication-action="cancel"]')).toHaveCount(0)
    await expect(page.locator('[data-channel-active]')).toContainText('Cancelled')
    // A cancelled channel is read-only: its tab shows the content without a text box.
    await expect(composerText(page)).toHaveCount(0)
    await expect(page.locator('[data-publication-draft-preview="true"]')).toBeVisible()
    let lifecycleState: 'due' | 'failed' = 'due'
    let sourceConflict = false
    const baselineResponse = await page.request.get(
        `/api/projects/${projectId}/publications/${publicationId}/editor`
    )
    expect(baselineResponse.status()).toBe(200)
    const baselineEditor = await baselineResponse.json()
    // Keep the related-publication summary consistent with the mocked editor lifecycle.
    await page.route(
        url => url.pathname === `/api/projects/${projectId}/publications`,
        async route => {
            await fulfillEditedJson(route, payload => {
                for (const publication of payload.publications) {
                    if (publication.id === publicationId) {
                        publication.state = lifecycleState === 'due' ? 'scheduled' : 'failed'
                    }
                }
            })
        }
    )
    // The post editor reads the post on its own; a newer post makes this channel behind.
    await page.route(
        url => url.pathname === `/api/projects/${projectId}/posts/${baselineEditor.editor.post.id}`,
        async route => {
            await fulfillEditedJson(route, payload => {
                if (sourceConflict)
                    payload.post.sourceRevision = baselineEditor.editor.draft.sourceRevision + 1
            })
        }
    )
    await page.route(
        `**/api/projects/${projectId}/publications/${publicationId}/editor`,
        async route => {
            const payload = structuredClone(baselineEditor) as {
                editor: {
                    publication: Record<string, unknown>
                    draft: { sourceRevision: number; revision: number }
                    post: { sourceRevision: number }
                }
            }
            payload.editor.publication = {
                ...payload.editor.publication,
                deliveryMode: lifecycleState === 'due' ? 'manual' : 'automatic',
                errorMessage:
                    lifecycleState === 'failed'
                        ? 'The destination rejected the publication. Review the account connection.'
                        : null,
                scheduledAt: Date.now() - 60_000,
                state: lifecycleState === 'due' ? 'scheduled' : 'failed',
            }
            if (sourceConflict) {
                payload.editor.post.sourceRevision = payload.editor.draft.sourceRevision + 1
            }
            await route.fulfill({ status: 200, json: payload })
        }
    )

    await page.reload()
    await expect(page.locator('[data-publication-action="record-published"]')).toBeVisible()
    const editorNotice = page.locator('[data-publication-editor-message]')
    await expect(editorNotice).toHaveAttribute('role', 'status')
    await expect(editorNotice).toContainText('The publication changed in the background.')
    await expect(editorNotice).not.toContainText('Editor status')
    await expect(page.locator('[data-channel-active]')).toContainText('Confirmation pending')

    await captureEvidenceScreenshot(page, testInfo, 'manual-detail-desktop.png', { fullPage: true })
    lifecycleState = 'failed'
    await page.reload()
    await expect(page.locator('[data-publication-action="retry"]')).toBeVisible()
    await expect(page.locator('[data-publication-error="true"]')).toContainText(
        'The destination rejected the publication.'
    )
    await captureEvidenceScreenshot(page, testInfo, 'failed-detail-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    const failedDetailWidth = await page.locator('[data-dashboard-scroll]').evaluate(region => ({
        client: region.clientWidth,
        scroll: region.scrollWidth,
    }))
    expect(failedDetailWidth.scroll).toBeLessThanOrEqual(failedDetailWidth.client)
    await captureEvidenceScreenshot(page, testInfo, 'failed-detail-mobile.png', { fullPage: true })
    sourceConflict = true
    await page.reload()
    const conflict = page.locator('[data-publication-conflict]')
    await expect(editorNotice).toHaveCount(0)
    await expect(conflict).toHaveCount(0)
    await expect(page.getByRole('status', { name: 'Conflict', exact: true })).toHaveCount(0)
    await expect(
        page.getByText('The post changed. 1 channel still uses the previous version.', {
            exact: true,
        })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Review and update', exact: true })).toBeEnabled()
    await captureEvidenceScreenshot(page, testInfo, 'stale-version-mobile.png', { fullPage: true })
})

test('puts a cancelled post back in drafts, from the notice and from the page', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `E2E restored destination ${suffix}`, profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: `E2E restored source ${suffix}` },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86_400_000,
                    targetContent: { body: 'E2E restored text', media: [] },
                },
            ],
        },
    })
    expect(postResponse.status()).toBe(201)
    const { publications } = (await postResponse.json()) as { publications: { id: string }[] }
    const publicationId = publications[0]!.id
    const state = async () => {
        const response = await page.request.get(
            `/api/projects/${projectId}/publications/${publicationId}/editor`
        )
        return (await response.json()).editor.publication.state as string
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/${publicationId}`)
    const active = page.locator('[data-channel-active]')

    await active.locator('[data-publication-row-actions]').click()
    await page.locator('[data-publication-action="cancel"]').click()
    await page.locator('[data-publication-cancel-confirm="true"]').click()
    await expect(active).toContainText('Cancelled')
    await page
        .locator('[data-slot="toast"]')
        .getByRole('button', { name: 'Restore as draft', exact: true })
        .click()
    await expect(active).toContainText('Draft')
    await expect(composerText(page)).toHaveText('E2E restored text')
    expect(await state()).toBe('draft')

    // Later, once the notice is gone, the page itself offers the same way back.
    const promoted = await page.request.post(
        `/api/projects/${projectId}/publications/${publicationId}/draft/promote`,
        { data: { expectedRevision: 1, scheduledAt: Date.now() + 86_400_000 } }
    )
    expect(promoted.ok()).toBe(true)
    const cancel = await page.request.patch(`/api/projects/${projectId}/publications/cancel`, {
        data: { publicationIds: [publicationId] },
    })
    expect(cancel.ok()).toBe(true)
    await page.reload()
    await expect(composerText(page)).toHaveCount(0)
    await page.locator('[data-post-restore-action]').click()
    await expect(active).toContainText('Draft')
    await expect(composerText(page)).toBeVisible()
    expect(await state()).toBe('draft')
})

test('shows the active-profile refusal when promotion rejects a superseded draft', async ({
    page,
}) => {
    test.setTimeout(90_000)

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `E2E active profile destination ${suffix}`, profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const channel = (await channelResponse.json()) as { channel: { id: string } }
    const initialBody = 'Active profile body one'
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: `E2E active profile source ${suffix}` },
                media: [],
            },
            publications: [
                {
                    channelId: channel.channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86_400_000,
                    targetContent: { body: initialBody, media: [] },
                },
            ],
        },
    })
    expect(postResponse.status()).toBe(201)
    const created = (await postResponse.json()) as { publications: { id: string }[] }
    const publication = created.publications[0]
    if (publication === undefined) throw new Error('The active-profile publication is missing')
    const editorUrl = `/dashboard/projects/${projectId}/publications/${publication.id}`
    await page.goto(editorUrl)

    const action = saveButton(page)
    await expect(action).toHaveCount(0)
    const bodyField = await editActiveChannel(page)
    await expect(bodyField).toHaveText(initialBody)

    const profileResponse = await page.request.get(
        `/api/projects/${projectId}/channels/${channel.channel.id}/profile`
    )
    expect(profileResponse.status()).toBe(200)
    const profileState = (await profileResponse.json()) as { active: { profile: unknown } }
    const profile = structuredClone(profileState.active.profile) as {
        contentSchema: { properties: { body: { maxLength: number } } }
        capabilities: { revision: string; textFields: Array<{ maxLength: number }> }
        profileHash: string
        schemaHash: string
    }
    profile.contentSchema.properties.body.maxLength = 10
    const textField = profile.capabilities.textFields[0]
    if (textField === undefined) throw new Error('The manual profile has no text field')
    textField.maxLength = 10
    profile.capabilities.revision = 'manual-message-v2'
    profile.profileHash = 'sha256:postdot-manual-message-e2e-v2'
    profile.schemaHash = 'sha256:postdot-manual-message-schema-e2e-v2'
    const draftResponse = await page.request.post(
        `/api/projects/${projectId}/channels/${channel.channel.id}/profile-drafts`,
        { data: { profile } }
    )
    expect(draftResponse.status()).toBe(200)
    const profileDraft = (await draftResponse.json()) as { profile: { id: string } }
    const activationResponse = await page.request.post(
        `/api/projects/${projectId}/channels/${channel.channel.id}/profile-drafts/${profileDraft.profile.id}/activate`,
        { data: { expectedRevision: 1 } }
    )
    expect(activationResponse.status()).toBe(200)

    await page.reload()
    await editActiveChannel(page)
    const replacementBody = 'Active profile body two'
    await bodyField.fill(replacementBody)
    await expect(action).toBeEnabled()
    await action.click()

    await expect(
        page.getByText(/This channel’s content rules changed after this draft was saved/)
    ).toBeVisible()
    await expect(
        page.getByRole('button', { name: 'Check server status', exact: true })
    ).toHaveCount(0)
    await expect(page.locator('[data-publication-recovery-decision]')).toHaveCount(0)
    await expect(bodyField).toHaveText(replacementBody)
    const finalEditorResponse = await page.request.get(
        `/api/projects/${projectId}/publications/${publication.id}/editor`
    )
    expect(finalEditorResponse.status()).toBe(200)
    const finalEditor = (await finalEditorResponse.json()) as {
        editor: {
            publication: { state: string }
            draft: { revision: number; content: { body: string } }
            selectedTarget: unknown
        }
    }
    expect(finalEditor.editor.publication.state).toBe('scheduled')
    expect(finalEditor.editor.draft.content.body).toBe(replacementBody)
    expect(finalEditor.editor.selectedTarget).toMatchObject({ content: { body: initialBody } })
})

test('adapts a draft explicitly without changing its source or selecting a publication target', async ({
    page,
}, testInfo) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Adoption channel', profile: 'manual-message' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const initialState = await (
        await page.request.get(`/api/projects/${projectId}/channels/${channel.id}/profile`)
    ).json()
    const initialProfile = structuredClone(initialState.active.profile)
    initialProfile.contentSchema.properties.rating = { type: 'number', title: 'Rating' }
    initialProfile.contentSchema.properties.note = { type: 'string', title: 'Editorial note' }
    const initialDraft = await page.request.post(
        `/api/projects/${projectId}/channels/${channel.id}/profile-drafts`,
        { data: { profile: initialProfile } }
    )
    expect(initialDraft.status()).toBe(200)
    const initialVersion = (await initialDraft.json()).profile
    expect(
        (
            await page.request.post(
                `/api/projects/${projectId}/channels/${channel.id}/profile-drafts/${initialVersion.id}/activate`,
                { data: { expectedRevision: initialVersion.revision } }
            )
        ).status()
    ).toBe(200)
    const createdResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { text: 'Source stays unchanged', format: 'plain_text' },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        body: 'Previous destination',
                        media: [],
                        rating: 0,
                        note: 'Keep the editorial rationale',
                    },
                },
            ],
        },
    })
    expect(createdResponse.status()).toBe(201)
    const publicationId = (await createdResponse.json()).publications[0].id
    const apiUrl = `/api/projects/${projectId}/publications/${publicationId}`
    const state = await (
        await page.request.get(`/api/projects/${projectId}/channels/${channel.id}/profile`)
    ).json()
    const profile = structuredClone(state.active.profile)
    profile.contentSchema.properties.rating = { type: 'string', title: 'Rating' }
    delete profile.contentSchema.properties.note
    const bodySchema = profile.contentSchema.properties.body
    delete profile.contentSchema.properties.body
    profile.contentSchema.properties.article = {
        type: 'object',
        properties: { body: bodySchema },
        required: ['body'],
        additionalProperties: false,
    }
    profile.contentSchema.required = profile.contentSchema.required.map((name: string) =>
        name === 'body' ? 'article' : name
    )
    profile.fieldBindings.find((binding: { id: string }) => binding.id === 'body').path =
        '/article/body'
    profile.profileHash = 'adoption-browser-profile'
    profile.schemaHash = 'adoption-browser-schema'
    const draftResponse = await page.request.post(
        `/api/projects/${projectId}/channels/${channel.id}/profile-drafts`,
        { data: { profile } }
    )
    expect(draftResponse.status()).toBe(200)
    const version = (await draftResponse.json()).profile
    expect(
        (
            await page.request.post(
                `/api/projects/${projectId}/channels/${channel.id}/profile-drafts/${version.id}/activate`,
                { data: { expectedRevision: version.revision } }
            )
        ).status()
    ).toBe(200)
    let before = (await (await page.request.get(`${apiUrl}/editor`)).json()).editor
    await page.goto(`/dashboard/projects/${projectId}/publications/${publicationId}`)
    await page.getByRole('button', { name: 'Adapt to current rules', exact: true }).click()
    const adaptation = page.getByRole('region', { name: 'Adapt to current rules', exact: true })
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeDisabled()
    await adaptation.getByRole('button', { name: 'Validate adaptation', exact: true }).click()
    await expect(adaptation.getByRole('alert')).toBeVisible()
    await expect(
        adaptation.getByText('Changed field format: Rating.', { exact: false })
    ).toBeVisible()
    await expect(
        adaptation.getByText('No matching field: Editorial note.', { exact: false })
    ).toBeVisible()
    await expect(
        adaptation.getByRole('button', { name: 'Reuse previous Rating', exact: true })
    ).toHaveCount(0)
    await expect(adaptation.locator('[data-adoption-fields]')).toContainText(
        'Keep the editorial rationale'
    )
    await expect(
        adaptation.locator('[data-adoption-fields] dd').filter({ hasText: /^0$/ })
    ).toBeVisible()
    await adaptation.getByRole('button', { name: 'Reuse previous Body', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Reuse previous Media', exact: true }).click()
    await expect(adaptation.locator('[data-target-field="body"] textarea')).toHaveValue(
        'Previous destination'
    )
    await captureEvidenceScreenshot(page, testInfo, 'adoption-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 820, height: 1180 })
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await captureEvidenceScreenshot(page, testInfo, 'adoption-tablet.png', { fullPage: true })
    const previousSummary = adaptation
        .locator('summary')
        .filter({ hasText: /^Complete previous draft$/ })
    await previousSummary.focus()
    await page.keyboard.press('Enter')
    await expect(adaptation.locator('[data-target-readonly]').last()).toContainText(
        'Keep the editorial rationale'
    )
    await previousSummary.focus()
    await page.keyboard.press('Enter')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(
        adaptation.getByRole('button', { name: 'Validate adaptation', exact: true })
    ).toBeVisible()
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await captureEvidenceScreenshot(page, testInfo, 'adoption-mobile.png', { fullPage: true })
    await switchTheme(page, 'light')
    await captureEvidenceScreenshot(page, testInfo, 'adoption-mobile-light.png', { fullPage: true })
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    const frenchAdaptation = page.getByRole('region', {
        name: frenchTranslation('profile_adoption_title'),
        exact: true,
    })
    await expect(
        frenchAdaptation.getByText(
            renderCatalogMessage(frenchTranslation('profile_adoption_type_changed'), 'fr', {
                field: 'Rating',
            }),
            { exact: false }
        )
    ).toBeVisible()
    await expect(
        frenchAdaptation.getByText(
            renderCatalogMessage(frenchTranslation('profile_adoption_unmapped'), 'fr', {
                field: 'Editorial note',
            }),
            { exact: false }
        )
    ).toBeVisible()
    await captureEvidenceScreenshot(page, testInfo, 'adoption-mobile-french.png', {
        fullPage: true,
    })
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'English', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect((await (await page.request.get(`${apiUrl}/editor`)).json()).editor).toEqual(before)
    await page.getByRole('button', { name: 'Adapt to current rules', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Reuse previous Body', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Reuse previous Media', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Validate adaptation', exact: true }).click()
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeEnabled()
    await adaptation.locator('[data-target-field="body"] textarea').fill('Edited candidate')
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeDisabled()
    await adaptation.getByRole('button', { name: 'Reuse previous Body', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Validate adaptation', exact: true }).click()
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeEnabled()
    expect(
        (
            await page.request.patch(`${apiUrl}/draft`, {
                data: {
                    expectedRevision: before.draft.revision,
                    targetContent: {
                        body: 'Concurrent destination',
                        media: [],
                        rating: 0,
                        note: 'Keep the editorial rationale',
                    },
                },
            })
        ).status()
    ).toBe(200)
    before = (await (await page.request.get(`${apiUrl}/editor`)).json()).editor
    await adaptation.getByRole('button', { name: 'Save adapted draft', exact: true }).click()
    await expect(adaptation.getByRole('alert')).toBeVisible()
    await expect(adaptation.locator('[data-target-field="body"] textarea')).toHaveValue(
        'Previous destination'
    )
    await adaptation
        .getByRole('button', { name: 'Review latest draft and rules', exact: true })
        .click()
    await expect(adaptation.getByRole('alert')).toHaveCount(0)
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeDisabled()
    await adaptation.getByRole('button', { name: 'Validate adaptation', exact: true }).click()
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeEnabled()
    await adaptation.getByRole('button', { name: 'Save adapted draft', exact: true }).click()
    await expect(adaptation).toHaveCount(0)
    const after = (await (await page.request.get(`${apiUrl}/editor`)).json()).editor
    expect(after.post).toEqual(before.post)
    expect(after.publication).toEqual(before.publication)
    expect(after.selectedTarget).toEqual(before.selectedTarget)
    expect(after.draft.profileVersionId).toBe(version.id)
    expect(after.draft.content).toEqual({ article: { body: 'Previous destination' }, media: [] })
    await page.reload()
    await page.getByText('Previous drafts kept during adaptation', { exact: true }).click()
    await expect(page.locator('pre').filter({ hasText: 'Concurrent destination' })).toBeVisible()
    await expect(page.locator('pre').filter({ hasText: 'Concurrent destination' })).toContainText(
        'Keep the editorial rationale'
    )
    expect(
        (await (await page.request.get(`${apiUrl}/draft/adoptions`)).json()).adoptions[0].draft
    ).toEqual(before.draft)
    await page.evaluate(({ key, buffer }) => localStorage.setItem(key, JSON.stringify(buffer)), {
        key: `postdot:publication-editor:v3:${encodeURIComponent(projectId)}:${encodeURIComponent(publicationId)}`,
        buffer: {
            version: 3,
            baseRevision: after.draft.revision + 1,
            sourceContent: before.post.sourceContent,
            targetText: JSON.stringify({ body: 'Legacy local text' }),
            scheduleValue: '',
            timeZone: 'UTC',
        },
    })
    await page.reload()
    await expect(page.getByText('Restored your unsaved changes', { exact: true })).toHaveCount(0)
    await expect(composerText(page)).toHaveText('Previous destination')
    expect((await (await page.request.get(`${apiUrl}/editor`)).json()).editor).toEqual(after)
})

async function createAccountAndProject(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E detail project ${suffix}`,
        navigateToOverview: true,
    })
    return projectId
}

test('requires destination confirmation after reconnecting while retaining the scheduled target', async ({
    page,
}, testInfo) => {
    const projectId = await createAccountAndProject(page, randomUUID().slice(0, 8))
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'LinkedIn', profile: 'linkedin' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const { spawnSync } = await import('node:child_process')
    const { join } = await import('node:path')
    const { isSafeE2EDataDirectory } = await import('../scripts/e2e-runtime')
    const directory = process.env.POSTDOT_E2E_DATA_DIRECTORY
    if (!isSafeE2EDataDirectory(directory)) throw new Error('Unsafe destination fixture directory')
    function connect(replace: boolean) {
        const result = spawnSync(
            'bun',
            [
                '-e',
                `
            import {createDatabase, closeDatabase, createPublisherStore, createPublisherCredentialStore, createPublisherCredentialCipher} from './packages/db/src/index.ts';
            const [file, projectId, channelId, replace] = Bun.argv.slice(1);
            const db = createDatabase(file);
            try {
                const actor = db.$client.query("select id, subject_id as subjectId from actors where project_id = ? and kind = 'human' limit 1").get(projectId);
                const credentials = createPublisherCredentialStore(db, {cipher: createPublisherCredentialCipher({keyId:'e2e-v1', key: new Uint8Array(Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef','hex'))})});
                const store = createPublisherStore(db, {credentialRevoker: credentials, connectionPolicies: {linkedin: {validateDestination: () => true}}});
                const existing = await store.getPublisherConnection(projectId, channelId, actor.subjectId);
                if (existing) await credentials.markPublisherCredentialReconnectRequired(projectId, existing.credentialId);
                const id = replace === 'true' ? 'replacement-account' : 'original-account';
                const credential = await credentials.createPublisherCredential({projectId, connectedByActorId:actor.id, providerId:'linkedin',externalAccountId:id,externalAccountName:id,scopes:['w_member_social'],accessToken:'synthetic-never-dispatched'});
                if (credential.kind !== 'created') throw new Error(credential.kind);
                const connected = await store.createPublisherConnection({projectId,channelId,subjectId:actor.subjectId,kind:'linkedin',credentialId:credential.credential.id,destination:{type:'member',id,name:replace==='true'?'Replacement destination':'Original destination'}, ...(existing ? {replaceNonActiveConnection:{id:existing.id,state:'reconnect_required'}} : {})});
                if (connected.kind !== 'created') throw new Error(connected.kind);
            } finally {closeDatabase(db)}
        `,
                join(directory!, 'postdot.sqlite'),
                projectId,
                channel.id,
                String(replace),
            ],
            { encoding: 'utf8' }
        )
        expect(result.status, result.stderr).toBe(0)
    }
    connect(false)
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: {
                body: { text: 'Keep this target and schedule', format: 'plain_text' },
                media: [],
            },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'automatic',
                    scheduledAt: Date.now() + 86400000,
                },
            ],
        },
    })
    expect(created.status()).toBe(201)
    const publication = (await created.json()).publications[0]
    const url = `/api/projects/${projectId}/publications/${publication.id}`
    const before = (await (await page.request.get(url + '/editor')).json()).editor
    const savedDraft = await page.request.patch(url + '/draft', {
        data: {
            expectedRevision: before.draft.revision,
            targetContent: { ...before.draft.content, commentary: 'Unapplied destination draft' },
        },
    })
    expect(savedDraft.status()).toBe(200)
    connect(true)
    await page.goto(`/dashboard/projects/${projectId}/publications/${publication.id}`)
    const section = page.locator('[data-publication-destination]')
    // The account is named as the platform shows it; its storage ids stay out of Studio
    // (ADR-103 §1, audit D3).
    await expect(section).toContainText('Current account: Replacement destination')
    await expect(section).not.toContainText('replacement-account')
    await expect(section.locator('[data-target-readonly]')).toContainText(
        'Keep this target and schedule'
    )
    await expect(section.locator('[data-target-readonly]')).not.toContainText(
        'Unapplied destination draft'
    )
    await expect(
        section.getByRole('button', { name: 'Confirm this account', exact: true })
    ).toBeEnabled()
    await expect(section).toContainText('Any delivery already scheduled can resume')
    await captureEvidenceScreenshot(page, testInfo, 'destination-desktop.png', { fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(
        section.getByRole('button', { name: frenchTranslation('destination_confirm'), exact: true })
    ).toBeEnabled()
    await captureEvidenceScreenshot(page, testInfo, 'destination-mobile-french.png', {
        fullPage: true,
        animations: 'disabled',
    })
    await page.route(
        '**/confirm-destination',
        async route => {
            const response = await route.fetch({
                postData: JSON.stringify({
                    expectedRevision: 0,
                    expectedTargetRevisionId: publication.targetRevisionId,
                }),
            })
            expect(response.status()).toBe(409)
            await route.fulfill({ response })
        },
        { times: 1 }
    )
    await section
        .getByRole('button', { name: frenchTranslation('destination_confirm'), exact: true })
        .click()
    await expect(section.getByRole('alert')).toHaveText(
        frenchTranslation('destination_refresh_failed')
    )
    await section
        .getByRole('button', { name: frenchTranslation('common_retry'), exact: true })
        .click()
    await expect(
        section.getByRole('button', { name: frenchTranslation('destination_confirm'), exact: true })
    ).toBeEnabled()
    await section
        .getByRole('button', { name: frenchTranslation('destination_confirm'), exact: true })
        .click()
    await expect(section.getByRole('button')).toHaveCount(0)
    const after = (await (await page.request.get(url + '/editor')).json()).editor
    expect(after.post).toEqual(before.post)
    expect(after.selectedTarget).toEqual(before.selectedTarget)
    expect(after.draft.content.commentary).toBe('Unapplied destination draft')
    expect(after.publication.scheduledAt).toBe(before.publication.scheduledAt)
    await page.reload()
    await expect(
        page.getByRole('button', { name: frenchTranslation('destination_confirm'), exact: true })
    ).toHaveCount(0)
})

test('copies a canonical internal link from Queue and publication details', async ({ page }) => {
    const fixture = await accounts(page)
    try {
        const { channels } = await (
            await page.request.get(`/api/projects/${fixture.project.id}/channels`)
        ).json()
        const created = await page.request.post(`/api/projects/${fixture.project.id}/posts`, {
            data: {
                sourceContent: {
                    body: { format: 'plain_text', text: 'A publication to share with the team' },
                    media: [],
                },
                publications: [{ channelId: channels[0].id, deliveryMode: 'manual' }],
            },
        })
        expect(created.status()).toBe(201)
        const { publications } = await created.json()
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: {
                    writeText: async (value: string) => {
                        Object.assign(window, { copiedPublicationUrl: value })
                    },
                },
            })
        })
        const path = `/dashboard/projects/${fixture.project.id}/publications/${publications[0].id}`
        await page.goto(`/dashboard/projects/${fixture.project.id}/queue?filter=all`)
        const expected = new URL(path, page.url()).href
        await expect(
            page.getByRole('button', { name: 'Copy publication link', exact: true })
        ).toHaveCount(0)
        await page.locator('[data-publication-row-actions="true"]').click()
        await page.getByRole('menuitem', { name: 'Copy publication link', exact: true }).click()
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { copiedPublicationUrl: string }).copiedPublicationUrl
                )
            )
            .toBe(expected)
        await expect(page.getByText('Publication link copied', { exact: true })).toBeVisible()
        await page.goto(expected)
        await expect(
            page.getByRole('heading', { name: 'A publication to share with the team', exact: true })
        ).toBeVisible()
        // In the post editor the link is copied from the channel's menu (SPEC-013).
        await page
            .locator(
                `[data-publication-id="${publications[0].id}"] [data-publication-row-actions="true"]`
            )
            .click()
        await page.getByRole('menuitem', { name: 'Copy publication link', exact: true }).click()
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { copiedPublicationUrl: string }).copiedPublicationUrl
                )
            )
            .toBe(expected)
    } finally {
        await fixture.close()
    }
})

test('readers can copy manually when clipboard permission is denied, in French', async ({
    page,
}, testInfo) => {
    const fixture = await accounts(page)
    try {
        const { channels } = await (
            await page.request.get(`/api/projects/${fixture.project.id}/channels`)
        ).json()
        const created = await page.request.post(`/api/projects/${fixture.project.id}/posts`, {
            data: {
                sourceContent: {
                    body: { format: 'plain_text', text: 'A publication for a reader' },
                    media: [],
                },
                publications: [{ channelId: channels[0].id, deliveryMode: 'manual' }],
            },
        })
        expect(created.status()).toBe(201)
        const { publications } = await created.json()
        const { members } = await (
            await fixture.admin.request.get(`/api/projects/${fixture.project.id}/members`)
        ).json()
        const member = members.find((item: { userId: string }) => item.userId === fixture.second.id)
        expect(
            (
                await fixture.admin.request.patch(
                    `/api/projects/${fixture.project.id}/members/${member.id}`,
                    { data: { role: 'viewer' } }
                )
            ).status()
        ).toBe(200)
        await fixture.member.addInitScript(() => {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: {
                    writeText: async () => {
                        throw new DOMException('Clipboard unavailable', 'NotAllowedError')
                    },
                },
            })
        })
        const reader = await fixture.member.newPage()
        const path = `/dashboard/projects/${fixture.project.id}/publications/${publications[0].id}`
        await reader.goto(path)
        await openLanguageMenu(reader)
        await reader.getByRole('menuitem', { name: 'Français', exact: true }).click()
        await reader
            .locator(
                `[data-publication-id="${publications[0].id}"] [data-publication-row-actions="true"]`
            )
            .click()
        await reader
            .getByRole('menuitem', { name: 'Copier le lien de la publication', exact: true })
            .click()
        const dialog = reader.getByRole('dialog', {
            name: 'Copier le lien de la publication',
            exact: true,
        })
        await expect(dialog).toBeVisible()
        const input = dialog.getByRole('textbox', { name: 'Lien de la publication', exact: true })
        await expect(input).toHaveValue(new URL(path, reader.url()).href)
        await expect(input).toHaveJSProperty('readOnly', true)
        await expect(input).toBeFocused()
        await captureEvidenceScreenshot(reader, testInfo, 'manual-copy-fr.png')
        // The footer button; the corner one has the same name but no visible text.
        await dialog
            .getByRole('button', { name: 'Fermer', exact: true }) // cspell:disable-line
            .filter({ hasText: 'Fermer' }) // cspell:disable-line
            .click()
        await expect(dialog).toHaveCount(0)
    } finally {
        await fixture.close()
    }
})
