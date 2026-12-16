import { randomUUID } from 'node:crypto'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { switchTheme } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'
test('offers provider profiles as custom channel starters with read-only provider rules', async ({
    page,
}) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const channelName = `E2E-142 preset channel ${suffix}`
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel('Channel name').fill(channelName)

    await page.getByRole('radio', { name: 'Custom', exact: true }).click()
    await page.getByRole('button', { name: 'Content rules', exact: true }).click()

    const starter = page.getByRole('combobox', { name: 'Starter template', exact: true })
    await starter.click()
    await expect(page.getByRole('option', { name: 'Bluesky', exact: true })).toBeVisible()
    await page.getByRole('option', { name: 'Bluesky', exact: true }).click()

    await expect(
        page.getByText(
            'A copy of the platform’s content rules. Edit them to fit this custom channel.',
            {
                exact: true,
            }
        )
    ).toBeVisible()
    // A provider copy keeps the provider's own limits: the starter is not editable.
    const body = bodyGroup(page)
    await expect(bodyMaximum(page)).toBeDisabled()
    await expect(body).toContainText('The platform sets these limits.')

    const created = page.waitForResponse(
        response =>
            response.request().method() === 'POST' &&
            response.url().endsWith(`/api/projects/${projectId}/channels`)
    )
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    const createdResponse = await created
    expect(createdResponse.status(), await createdResponse.text()).toBe(201)
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()

    const state = await channelProfileState(page, projectId, channelName)
    const profile = state.active.profile
    expect(profile.id).toBe('custom-bluesky')
    expect(profile.origin).toBe('custom')
    expect(profile.execution).toMatchObject({ kind: 'built_in', contractId: 'bluesky' })
    expect(profile.schemaHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(profile.profileHash).toMatch(/^sha256:[a-f0-9]{64}$/)
})

test('shows affected publications before stricter rules apply, without rewriting them', async ({
    page,
}, info) => {
    test.setTimeout(60_000)
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await switchTheme(page, 'light')
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const channelName = `Impact channel ${suffix}`
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: channelName },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const profileUrl = `/api/projects/${projectId}/channels/${channel.id}/profile`
    const originalProfile = (await (await page.request.get(profileUrl)).json()).active

    const publications = []
    for (const [title, body] of [
        ['Short publication', 'OK'],
        ['Long publication', 'This publication has a longer body.'],
    ]) {
        const response = await page.request.post(`/api/projects/${projectId}/posts`, {
            data: {
                title,
                sourceContent: { body: { text: body, format: 'plain_text' }, media: [] },
                publications: [
                    {
                        channelId: channel.id,
                        deliveryMode: 'manual',
                        scheduledAt: Date.now() + 86_400_000,
                        targetContent: { body, media: [] },
                    },
                ],
            },
        })
        expect(response.status(), await response.text()).toBe(201)
        publications.push((await response.json()).publications[0])
    }
    const baseline = await Promise.all(
        publications.map(
            async publication =>
                (
                    await (
                        await page.request.get(
                            `/api/projects/${projectId}/publications/${publication.id}/editor`
                        )
                    ).json()
                ).editor
        )
    )
    const namesRoute = `**/api/projects/${projectId}/publications?*`
    await page.route(namesRoute, async route => {
        if (new URL(route.request().url()).searchParams.get('limit') === '100') {
            await route.fulfill({
                status: 503,
                json: { error: { code: 'test_unavailable', message: 'Names unavailable' } },
            })
        } else await route.continue()
    })
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: `Manage ${channelName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    // Limits read as numbers people write, with their unit.
    await expect(bodyMaximum(dialog)).toHaveValue('1,000,000')
    await expect(bodyGroup(dialog)).toContainText('characters')
    // Nothing changed yet: there is nothing to save.
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()

    await bodyMaximum(dialog).fill('12')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const impact = dialog.locator('[data-profile-impact]')
    await expect(
        dialog.getByRole('heading', { name: `Apply the new rules to ${channelName}?` })
    ).toBeVisible()
    await expect(impact).toContainText('Publication names could not be loaded.')
    await expect(impact.locator('[data-profile-impact-publication]')).toHaveCount(2)
    await expect(impact.getByRole('link', { name: 'Open', exact: true })).toHaveCount(2)
    await page.unroute(namesRoute)
    await impact.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(impact.getByText('Short publication', { exact: true })).toBeVisible()
    const longRow = impact.locator(`[data-profile-impact-publication="${publications[1].id}"]`)
    await expect(longRow).toContainText('Long publication')
    await expect(longRow).toContainText('Draft in progress')
    await expect(longRow).toContainText('Saved version waiting to be published')
    await expect(longRow.getByText('Needs review', { exact: true })).toHaveCount(2)
    await expect(impact.locator('[data-profile-impact-publication]').first()).toHaveAttribute(
        'data-profile-impact-publication',
        publications[1].id
    )
    // Studio shows people and consequences, never field paths or versions.
    await expect(impact).not.toContainText('/body')
    await expect(longRow.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute(
        'href',
        `/dashboard/projects/${projectId}/publications/${publications[1].id}`
    )

    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(longRow.getByRole('link')).toBeVisible()
        const dimensions = await dialog.evaluate(element => ({
            client: element.clientWidth,
            scroll: element.scrollWidth,
        }))
        expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
        await captureEvidenceScreenshot(page, info, `profile-impact-${width}.png`)
    }
    await page.setViewportSize({ width: 1280, height: 900 })

    // Going back keeps the edited rules; nothing has been applied.
    await dialog.getByRole('button', { name: 'Back to the rules', exact: true }).click()
    await expect(bodyMaximum(dialog)).toHaveValue('12')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await switchTheme(page, 'dark')
    await page.getByRole('button', { name: `Manage ${channelName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(bodyMaximum(dialog)).toHaveValue('12')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(longRow).toContainText('Long publication')
    await captureEvidenceScreenshot(page, info, 'profile-impact-dark.png')
    expect((await (await page.request.get(profileUrl)).json()).active).toEqual(originalProfile)
    for (const [index, publication] of publications.entries()) {
        expect(
            (
                await (
                    await page.request.get(
                        `/api/projects/${projectId}/publications/${publication.id}/editor`
                    )
                ).json()
            ).editor
        ).toEqual(baseline[index])
    }
    await longRow.getByRole('link', { name: 'Open', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/publications/${publications[1].id}$`))
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // UX-774: a channel published by hand opens as the platform shows it.
    await expect(page.locator('[data-channel-read-view]')).toContainText(
        'This publication has a longer body.'
    )
})

test('applies compatible rules in one save', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const channelName = `One save ${suffix}`
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: channelName },
    })
    const { channel } = await response.json()
    const profileUrl = `/api/projects/${projectId}/channels/${channel.id}/profile`
    const original = (await (await page.request.get(profileUrl)).json()).active
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: `Manage ${channelName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    await bodyMaximum(dialog).fill('2,000')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(`Content rules saved for ${channelName}`)).toBeVisible()
    await expect(page.locator('[data-channel-dialog-body]')).toHaveCount(0)
    const active = (await (await page.request.get(profileUrl)).json()).active
    expect(active.version).toBe(original.version + 1)
    expect(active.profile.contentSchema.properties.body.maxLength).toBe(2000)
})

test('confirms stricter rules, preserves affected work, and exposes explicit adaptation', async ({
    page,
}, info) => {
    test.setTimeout(60_000)
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const channelName = `Activation channel ${suffix}`
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: channelName },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = await channelResponse.json()
    const channelUrl = `/api/projects/${projectId}/channels/${channel.id}`
    const original = (await (await page.request.get(`${channelUrl}/profile`)).json()).active
    async function createPublication(title: string, body: string) {
        const response = await page.request.post(`/api/projects/${projectId}/posts`, {
            data: {
                title,
                sourceContent: { body: { text: body, format: 'plain_text' }, media: [] },
                publications: [
                    {
                        channelId: channel.id,
                        deliveryMode: 'manual',
                        scheduledAt: Date.now() + 1000,
                        targetContent: { body, media: [] },
                    },
                ],
            },
        })
        expect(response.status(), await response.text()).toBe(201)
        return (await response.json()).publications[0]
    }
    async function readEditor(id: string) {
        return (
            await (
                await page.request.get(`/api/projects/${projectId}/publications/${id}/editor`)
            ).json()
        ).editor
    }
    const short = await createPublication('Compatible publication', 'OK')
    const long = await createPublication(
        'Publication needing adaptation',
        'Keep this previous destination text intact.'
    )
    await expect
        .poll(async () =>
            (
                await (await page.request.get(`/api/projects/${projectId}/publications/due`)).json()
            ).publications.map((p: { id: string }) => p.id)
        )
        .toContain(long.id)
    // Move eligibility changes when the requested time passes. Snapshot after it is due.
    const before = await readEditor(long.id)
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: `Manage ${channelName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    await expect(bodyMaximum(dialog)).toHaveValue('1,000,000')
    await bodyMaximum(dialog).fill('12')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(
        dialog.getByRole('heading', { name: `Apply the new rules to ${channelName}?`, exact: true })
    ).toBeFocused()
    await expect(dialog.locator(`[data-profile-impact-publication="${long.id}"]`)).toContainText(
        'Needs review'
    )
    await expect(dialog).toContainText('won’t be published until you adjust them')
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Back to the rules', exact: true }).click()
    expect((await (await page.request.get(`${channelUrl}/profile`)).json()).active).toEqual(
        original
    )
    expect(await readEditor(long.id)).toEqual(before)

    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Apply rules', exact: true })).toBeEnabled()
    const saved = (await (await page.request.get(`${channelUrl}/profile`)).json()).draft
    const replacement = structuredClone(saved.profile)
    replacement.profileHash = `sha256:replacement-profile-${suffix}`
    replacement.schemaHash = `sha256:replacement-schema-${suffix}`
    replacement.contentSchema.properties.body.maxLength = 10
    replacement.capabilities.textFields.find(
        (field: { bindingId: string }) => field.bindingId === 'body'
    ).maxLength = 10
    const changed = await page.request.post(`${channelUrl}/profile-drafts`, {
        data: { profile: replacement, expectedRevision: saved.revision },
    })
    expect(changed.status()).toBe(200)
    const refused = page.waitForResponse(
        response => response.url().endsWith('/activate') && response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Apply rules', exact: true }).click()
    expect((await refused).ok()).toBe(false)
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    expect((await (await page.request.get(`${channelUrl}/profile`)).json()).active).toEqual(
        original
    )
    await dialog.getByRole('button', { name: 'Reload the saved rules', exact: true }).click()
    await expect(bodyMaximum(dialog)).toHaveValue('10')
    const late = await createPublication(
        'Created after the edit',
        'Also needs review under the smaller limit.'
    )
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.locator(`[data-profile-impact-publication="${late.id}"]`)).toBeVisible()
    await page.setViewportSize({ width: 390, height: 900 })
    await captureEvidenceScreenshot(page, info, 'activation-confirm-mobile.png')
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const finalLate = await createPublication(
        'Created during confirmation',
        'The server evaluates current work at activation.'
    )
    const activated = page.waitForResponse(
        response => response.url().endsWith('/activate') && response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Apply rules', exact: true }).click()
    const activationResponse = await activated
    expect(activationResponse.status()).toBe(200)
    const result = await activationResponse.json()
    await expect(
        dialog.getByRole('heading', { name: `New rules apply to ${channelName}`, exact: true })
    ).toBeFocused()
    await expect(
        dialog.locator(`[data-profile-impact-publication="${finalLate.id}"]`)
    ).toContainText('Needs review')
    await expect(dialog.getByRole('button', { name: 'Apply rules', exact: true })).toHaveCount(0)
    const after = await readEditor(long.id)
    expect(after.post).toEqual(before.post)
    expect(after.selectedTarget).toEqual(before.selectedTarget)
    expect(after.draft.content).toEqual(before.draft.content)
    expect(after.draft.profileVersionId).toBe(before.draft.profileVersionId)
    expect(after.draft.reviewState).toBe('review_required')
    expect(after.publication.reviewState).toBe('review_required')
    expect(after.publication.scheduledAt).toBe(before.publication.scheduledAt)
    expect(after.publication.state).toBe(before.publication.state)
    expect((await (await page.request.get(`${channelUrl}/profile`)).json()).active.id).toBe(
        result.profile.id
    )
    const due = (
        await (await page.request.get(`/api/projects/${projectId}/publications/due`)).json()
    ).publications.map((p: { id: string }) => p.id)
    expect(due).toContain(short.id)
    expect(due).not.toContain(long.id)
    expect(due).not.toContain(late.id)
    expect(due).not.toContain(finalLate.id)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect
        .poll(() => dialog.evaluate(element => element.getBoundingClientRect().width))
        .toBeGreaterThan(600)
    await captureEvidenceScreenshot(page, info, 'activation-result-desktop.png')
    await dialog
        .locator(`[data-profile-impact-publication="${long.id}"]`)
        .getByRole('link', { name: 'Open', exact: true })
        .click()
    await expect(page).toHaveURL(new RegExp(`/publications/${long.id}$`))
    await page.getByRole('button', { name: 'Adapt to current rules', exact: true }).click()
    const adaptation = page.getByRole('region', { name: 'Adapt to current rules', exact: true })
    await adaptation.getByRole('button', { name: 'Reuse previous Body', exact: true }).click()
    await adaptation.getByRole('button', { name: 'Reuse previous Media', exact: true }).click()
    await adaptation.locator('[data-target-field="body"] textarea').fill('Fixed')
    await adaptation.getByRole('button', { name: 'Validate adaptation', exact: true }).click()
    await expect(
        adaptation.getByRole('button', { name: 'Save adapted draft', exact: true })
    ).toBeEnabled()
    await adaptation.getByRole('button', { name: 'Save adapted draft', exact: true }).click()
    await expect(adaptation).toHaveCount(0)
    const repaired = await readEditor(long.id)
    expect(repaired.draft.profileVersionId).toBe(result.profile.id)
    expect(repaired.draft.content.body).toBe('Fixed')
    expect(repaired.selectedTarget).toEqual(before.selectedTarget)
    expect(repaired.post).toEqual(before.post)
    expect(repaired.publication.reviewState).toBe('review_required')
    expect(
        (
            await (await page.request.get(`/api/projects/${projectId}/publications/due`)).json()
        ).publications.map((p: { id: string }) => p.id)
    ).not.toContain(long.id)
})

test('saves rules repeatedly while Postdot owns technical metadata out of sight', async ({
    page,
}, info) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const response = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Fingerprints ${suffix}` },
    })
    expect(response.status()).toBe(201)
    const { channel } = await response.json()
    const url = `/api/projects/${projectId}/channels/${channel.id}`
    const original = (await (await page.request.get(`${url}/profile`)).json()).active
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const dialog = page.locator('[data-slot="dialog-content"]')
    let saved = original
    for (const maxLength of [900, 800]) {
        await page
            .getByRole('button', { name: `Manage Fingerprints ${suffix}`, exact: true })
            .click()
        await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
        // Identity, versions and fingerprints stay out of Studio (ADR-103 §1).
        await expect(dialog).not.toContainText('sha256')
        await expect(dialog.locator('[data-profile-metadata]')).toHaveCount(0)
        await bodyMaximum(dialog).fill(String(maxLength))
        const done = page.waitForResponse(
            r => r.url().endsWith('/activate') && r.request().method() === 'POST'
        )
        await dialog.getByRole('button', { name: 'Save', exact: true }).click()
        expect((await done).status()).toBe(200)
        await expect(page.locator('[data-channel-dialog-body]')).toHaveCount(0)
        const next = (await (await page.request.get(`${url}/profile`)).json()).active
        expect(next.version).toBe(saved.version + 1)
        expect(next.profile.schemaHash).toMatch(/^sha256:[a-f0-9]{64}$/)
        expect(next.profile.schemaHash).not.toBe(saved.profile.schemaHash)
        expect(next.profile.profileHash).not.toBe(saved.profile.profileHash)
        saved = next
    }
    const identity = await page.request.post(`${url}/profile-drafts`, {
        data: { profile: { ...saved.profile, id: 'unwanted-identity' } },
    })
    expect(identity.status()).toBe(400)
    expect((await identity.json()).error.code).toBe('invalid_input')
    expect((await (await page.request.get(`${url}/profile`)).json()).active).toEqual(saved)
    await page.getByRole('button', { name: `Manage Fingerprints ${suffix}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(bodyMaximum(dialog)).toHaveValue('800')
    await page.setViewportSize({ width: 390, height: 900 })
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await captureEvidenceScreenshot(page, info, 'content-rules-mobile.png')
})

/** The structured form exposes the body rules as a named group. */
function bodyGroup(scope: Page | Locator): Locator {
    return scope.getByRole('group', { name: 'Body', exact: true })
}

function bodyMaximum(scope: Page | Locator): Locator {
    return bodyGroup(scope).getByLabel('Maximum length', { exact: true })
}

async function channelProfileState(page: Page, projectId: string, channelName: string) {
    const channels = (
        (await (await page.request.get(`/api/projects/${projectId}/channels`)).json()) as {
            channels: { id: string; name: string }[]
        }
    ).channels
    const channel = channels.find(item => item.name === channelName)
    if (channel === undefined) throw new Error(`Channel not found: ${channelName}`)
    return (await (
        await page.request.get(`/api/projects/${projectId}/channels/${channel.id}/profile`)
    ).json()) as { active: { profile: Record<string, unknown> } }
}

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-142 project ${suffix}`,
        navigateToOverview: true,
    })
}

// GH #47: the channel actions menu must not stay open behind or after the dialogs it opens.
test('closes the channel actions menu when its dialogs open and save', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Channel menu operator',
            email: `channel-menu-${suffix}@example.test`,
            password: 'channel-menu-password-123',
        },
    })
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: `Menu project ${suffix}` },
    })
    expect(projectResponse.status()).toBe(201)
    const { project } = (await projectResponse.json()) as { project: { id: string } }

    const xName = `X.com ${suffix}`
    const blueskyName = `Bluesky ${suffix}`
    const manualName = `Manual ${suffix}`

    for (const data of [
        { name: xName, profile: 'x' },
        { name: blueskyName, profile: 'bluesky' },
        { name: manualName },
    ]) {
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data,
        })
        expect(channelResponse.status()).toBe(201)
    }

    await page.route('**/api/channel-profile-presets', async route => {
        const actual = await route.fetch()
        const catalog = (await actual.json()) as {
            presets: Array<{
                id: string
                profile: {
                    contentSchema: { properties: { text: { maxLength: number } } }
                    capabilities: {
                        textFields: Array<{ maxLength?: number; maxGraphemes?: number }>
                    }
                }
            }>
        }
        const preset = catalog.presets.find(item => item.id === 'x')
        if (preset) {
            preset.profile.contentSchema.properties.text.maxLength = 260
            if (preset.profile.capabilities.textFields[0]) {
                preset.profile.capabilities.textFields[0].maxLength = 260
                preset.profile.capabilities.textFields[0].maxGraphemes = 260
            }
        }
        await route.fulfill({ response: actual, json: catalog })
    })

    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()

    const xTrigger = page.getByRole('button', { name: `Manage ${xName}`, exact: true })
    const blueskyTrigger = page.getByRole('button', { name: `Manage ${blueskyName}`, exact: true })
    const manualTrigger = page.getByRole('button', { name: `Manage ${manualName}`, exact: true })
    // Toasts also carry the dialog role; only the action dialog matters here.
    const dialog = page.locator('[role="dialog"]:not([data-slot="toast"])')

    // 1. Built-in channel: restore default Content rules and save.
    await xTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('menu')).toHaveCount(0)

    await dialog.getByRole('button', { name: 'Restore the default rules', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(`Content rules saved for ${xName}`)).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)

    // Another channel's actions menu opens cleanly right after saving.
    await blueskyTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Content rules', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)

    // 2. Manual channel: edit Content rules and save.
    await manualTrigger.click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog).toBeVisible()
    await dialog
        .getByRole('group', { name: 'Body' })
        .getByLabel('Maximum length', { exact: true })
        .fill('240')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText(`Content rules saved for ${manualName}`)).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)

    // 3. The other dialog-opening actions close the menu too.
    for (const itemName of [
        'Rename',
        'Posting limits…',
        'Make available in other projects…',
        'Archive',
    ]) {
        await xTrigger.click()
        await expect(page.getByRole('menu')).toHaveCount(1)
        await page.getByRole('menuitem', { name: itemName, exact: true }).click()
        await expect(dialog).toBeVisible()
        await expect(page.getByRole('menu')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(page.getByRole('menu')).toHaveCount(0)
    }

    // Confirm another channel's menu still opens after closing those dialogs.
    await blueskyTrigger.click()
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible()
})
