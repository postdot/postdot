import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu } from './locale'
import { renderCatalogMessage } from './support/catalog'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject } from './support/session'

// Where a channel's rules come from and what a broken definition says: a shipped template
// loaded locally with its impact and activation, a channel marked when newer rules ship (GH
// #48), and field-level errors that keep the saved profile until a valid draft is saved.

test('loads a shipped template locally and preserves explicit impact and activation', async ({
    page,
}) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Profile operator',
            email: `profile-${randomUUID()}@postdot.local`,
            password: 'profile-fixture-password',
        },
    })
    const projectResponse = await page.request.post('/api/projects', {
        data: { name: 'Template updates', timeZone: 'UTC' },
    })
    const { project } = await projectResponse.json()
    const response = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Bluesky updates', profile: 'bluesky' },
    })
    expect(response.status()).toBe(201)
    const { channel } = await response.json()
    const profileUrl = `/api/projects/${project.id}/channels/${channel.id}/profile`
    const original = (await (await page.request.get(profileUrl)).json()).active
    const publicationIds: string[] = []
    for (const length of [280, 180]) {
        const post = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: {
                    body: { format: 'plain_text', text: 'a'.repeat(length) },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            },
        })
        expect(post.status()).toBe(201)
        publicationIds.push((await post.json()).publications[0].id)
    }
    await page.route('**/api/channel-profile-presets', async route => {
        await fulfillEditedJson(route, catalog => {
            const preset = catalog.presets.find((item: { id: string }) => item.id === 'bluesky')
            preset.profile.contentSchema.properties.text.maxLength = 200
            preset.profile.capabilities.textFields[0].maxLength = 200
            preset.profile.capabilities.textFields[0].maxGraphemes = 200
        })
    })
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    await page.getByRole('button', { name: 'Manage Bluesky updates', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Restore the default rules', exact: true }).click()
    let state = await (await page.request.get(profileUrl)).json()
    expect(state.active).toEqual(original)
    expect(state.draft).toBeNull()
    // One publication would need review, so saving asks before applying.
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Apply rules', exact: true })).toBeEnabled()
    state = await (await page.request.get(profileUrl)).json()
    expect(state.active).toEqual(original)
    expect(state.draft.profile.capabilities.textFields[0].maxGraphemes).toBe(200)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Manage Bluesky updates', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
    await expect(
        dialog.getByRole('button', { name: 'Restore the default rules', exact: true })
    ).toHaveCount(0)
    const preview = page.waitForResponse(
        reply => reply.url().endsWith('/preview') && reply.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const { assessment } = await (await preview).json()
    expect(assessment.workingDrafts).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ id: publicationIds[0], state: 'review_required' }),
            expect.objectContaining({ id: publicationIds[1], state: 'compatible' }),
        ])
    )
    await dialog.getByRole('button', { name: 'Apply rules', exact: true }).click()
    await expect(
        dialog.getByRole('heading', { name: 'New rules apply to Bluesky updates', exact: true })
    ).toBeVisible()
    state = await (await page.request.get(profileUrl)).json()
    expect(state.active.profile.capabilities.textFields[0].maxGraphemes).toBe(200)
    expect(state.active.id).not.toBe(original.id)
})

// GH #48: a channel whose shipped rules have a newer version says so in the channel list and
// offers the update in its Content rules, apart from restoring edited rules.
test('marks a channel with newer shipped rules and offers the update', async ({ page }) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Rules updater',
            email: `rules-${randomUUID()}@postdot.local`,
            password: 'rules-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', { data: { name: 'Rules', timeZone: 'UTC' } })
    ).json()
    const created = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Older X', profile: 'x' },
    })
    expect(created.status()).toBe(201)
    const { channel } = await created.json()
    // The server would report this after an upgrade; the fixture says it directly.
    await page.route(`**/api/projects/${project.id}/channels`, async route => {
        if (route.request().method() !== 'GET') return route.continue()
        await fulfillEditedJson(route, body => {
            for (const item of body.channels) item.profileUpgradeAvailable = item.id === channel.id
        })
    })
    await page.route(
        `**/api/projects/${project.id}/channels/${channel.id}/profile`,
        async route => {
            if (route.request().method() !== 'GET') return route.continue()
            const actual = await route.fetch()
            await route.fulfill({
                response: actual,
                json: { ...(await actual.json()), upgradeAvailable: true },
            })
        }
    )
    await page.goto(`/dashboard/projects/${project.id}/channels`)
    const row = page.locator(`[data-channel-row="${channel.id}"]`)
    await expect(row).toContainText('Newer rules are available for this channel.')
    await row.getByRole('button', { name: 'Review new rules', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(
        dialog.getByRole('button', { name: 'Update to the latest rules', exact: true })
    ).toBeVisible()
    await expect(dialog).toContainText('Rules you changed for this channel are replaced.')
    await expect(
        dialog.getByRole('button', { name: 'Restore the default rules', exact: true })
    ).toHaveCount(0)
})

// Folded from profile-definition-validation.spec.ts.

interface EditableProfile {
    contentSchema: { properties: { body: { maxLength: number } } }
    fieldBindings: { id: string }[]
    capabilities: {
        revision: string
        textFields: { bindingId: string; maxLength: number }[]
        mediaFields: unknown[]
        relations: unknown[]
    }
    execution: { kind: string }
}

test('refuses malformed profile definitions without changing the saved profile', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const creation = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Validation channel' },
    })
    expect(creation.status()).toBe(201)
    const { channel } = await creation.json()
    const channelUrl = `/api/projects/${projectId}/channels/${channel.id}`
    const url = `${channelUrl}/profile`
    const original = await (await page.request.get(url)).json()
    const definition = editableDefinition(original.active.profile)

    const semantic = await page.request.post(`${channelUrl}/profile-drafts`, {
        data: { profile: withUnknownBinding(definition) },
    })
    expect(semantic.status()).toBe(400)
    const semanticRefusal = await semantic.json()
    expect(semanticRefusal.error.code).toBe('invalid_content')
    expect(semanticRefusal.error.issues).toContainEqual({
        path: '/capabilities/textFields/0/bindingId',
        code: 'capability.binding_missing',
    })
    expect(JSON.stringify(semanticRefusal)).not.toContain('FAKE_SENTINEL')
    expect(await (await page.request.get(url)).json()).toEqual(original)

    const structural = await page.request.post(`${channelUrl}/profile-drafts`, {
        data: { profile: { ...definition, capabilities: null } },
    })
    expect(structural.status()).toBe(400)
    const structuralRefusal = await structural.json()
    expect(structuralRefusal.error.code).toBe('invalid_content')
    expect(structuralRefusal.error.issues).toContainEqual({
        path: '/capabilities',
        code: 'profile.object_required',
    })
    expect(JSON.stringify(structuralRefusal)).not.toContain('FAKE_SENTINEL')
    expect(await (await page.request.get(url)).json()).toEqual(original)

    const identity = await page.request.post(`${channelUrl}/profile-drafts`, {
        data: { profile: { ...original.active.profile, id: 'unwanted-identity' } },
    })
    expect(identity.status()).toBe(400)
    expect((await identity.json()).error.code).toBe('invalid_input')
    expect(await (await page.request.get(url)).json()).toEqual(original)

    const valid = await page.request.post(`${channelUrl}/profile-drafts`, {
        data: { profile: definition },
    })
    expect(valid.status(), await valid.text()).toBe(200)
    const saved = await (await page.request.get(url)).json()
    expect(saved.active).toEqual(original.active)
    expect(saved.draft.revision).toBe(1)
    expect(saved.draft.profile.id).toBe(original.active.profile.id)
    expect(saved.draft.profile.origin).toBe(original.active.profile.origin)
    expect(saved.draft.profile.schemaHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(saved.draft.profile.profileHash).toMatch(/^sha256:[a-f0-9]{64}$/)
})

test('explains profile errors by field and preserves work until a valid draft is saved', async ({
    page,
}, info) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const projectId = new URL(page.url()).pathname.split('/')[3]!
    const creation = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Validation channel' },
    })
    expect(creation.status()).toBe(201)
    const { channel } = await creation.json()
    const url = `/api/projects/${projectId}/channels/${channel.id}/profile`
    const original = await (await page.request.get(url)).json()

    const refusal = {
        path: '/capabilities/textFields/0/bindingId',
        code: 'capability.binding_missing',
    }
    let refuse = true
    // The structured form keeps definitions valid, so a server refusal is staged.
    await page.route(
        url => url.pathname.endsWith('/profile-drafts'),
        async route => {
            if (!refuse || route.request().method() !== 'POST') {
                await route.continue()
                return
            }
            await route.fulfill({
                status: 400,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: {
                        code: 'invalid_content',
                        message: 'FAKE_SENTINEL raw diagnostic',
                        issues: [refusal],
                        issueCount: 1,
                    },
                }),
            })
        }
    )

    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: 'Manage Validation channel', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Content rules', exact: true }).click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    await expect(bodyMaximum(dialog)).toHaveValue('1,000,000')

    await bodyMaximum(dialog).fill('900')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const alert = dialog.getByRole('alert')
    await expect(alert).toContainText(en.profile_definition_invalid)
    // The reason is stated in words; the internal field path stays out of Studio.
    await expect(alert).not.toContainText('/capabilities/textFields/0/bindingId')
    await expect(alert).toContainText('Reference a field identifier defined in the channel rules.')
    await expect(alert).not.toContainText('FAKE_SENTINEL')
    await expect(alert).not.toContainText(en.api_request_failed)
    // The refusal keeps the operator's work and stays a single, field-level signal.
    await expect(bodyMaximum(dialog)).toHaveValue('900')
    await expect(page.getByText(en.channels_action_failed, { exact: true })).toHaveCount(0)
    expect(await (await page.request.get(url)).json()).toEqual(original)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(alert).toBeVisible()
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await captureEvidenceScreenshot(page, info, 'profile-validation-mobile.png')
    await page.setViewportSize({ width: 1280, height: 900 })

    // Editing the definition clears the stale diagnostic.
    await bodyMaximum(dialog).fill('800')
    await expect(dialog.getByRole('alert')).toHaveCount(0)

    refuse = false
    const valid = page.waitForResponse(
        response =>
            response.url().endsWith('/profile-drafts') && response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    expect((await valid).status()).toBe(200)
    // No publication is affected, so the one save applies the rules and closes.
    await expect(page.locator('[data-channel-dialog-body]')).toHaveCount(0)
    const saved = await (await page.request.get(url)).json()
    expect(saved.active.version).toBe(original.active.version + 1)
    expect(saved.draft).toBeNull()

    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await page
        .getByRole('button', {
            name: renderCatalogMessage(frenchTranslation('channel_manage'), 'fr', {
                channel: 'Validation channel',
            }),
            exact: true,
        })
        .click()
    await page
        .getByRole('menuitem', { name: frenchTranslation('channel_edit_profile'), exact: true })
        .click()
    const frenchDialog = page.locator('[data-slot="dialog-content"]')
    await expect(
        frenchDialog
            .getByRole('group', { name: frenchTranslation('editor_source_body'), exact: true })
            .getByLabel(frenchTranslation('builder_max_length'), { exact: true })
    ).toHaveValue('800')
    refusal.path = '/execution'
    refusal.code = 'profile.object_required'
    refuse = true
    // A save needs a change: edit the rules so the refused save is a real attempt.
    await frenchDialog
        .getByRole('group', { name: frenchTranslation('editor_source_body'), exact: true })
        .getByLabel(frenchTranslation('builder_max_length'), { exact: true })
        .fill('700')
    await page.getByRole('button', { name: frenchTranslation('common_save'), exact: true }).click()
    const frenchAlert = frenchDialog.getByRole('alert')
    await expect(frenchAlert).toContainText(frenchTranslation('profile_definition_invalid'))
    await expect(frenchAlert).not.toContainText('/execution')
    await expect(frenchAlert).toContainText(frenchTranslation('profile_issue_object'))
    await expect(frenchAlert).not.toContainText('FAKE_SENTINEL')
    refusal.path = ''
    refusal.code = 'FAKE_SENTINEL'
    await page.getByRole('button', { name: frenchTranslation('common_save'), exact: true }).click()
    await expect(frenchAlert).toContainText(frenchTranslation('profile_issue_general'))
    await expect(frenchAlert).not.toContainText('FAKE_SENTINEL')
    // The refused French saves changed nothing: the active rules stay exactly as saved.
    expect(await (await page.request.get(url)).json()).toEqual(saved)
})

function editableDefinition(profile: Record<string, unknown>): EditableProfile {
    return {
        contentSchema: profile.contentSchema as EditableProfile['contentSchema'],
        fieldBindings: profile.fieldBindings as EditableProfile['fieldBindings'],
        capabilities: profile.capabilities as EditableProfile['capabilities'],
        execution: profile.execution as EditableProfile['execution'],
    }
}

function withUnknownBinding(definition: EditableProfile): EditableProfile {
    return {
        ...definition,
        capabilities: {
            ...definition.capabilities,
            textFields: definition.capabilities.textFields.map(field =>
                field.bindingId === 'body' ? { ...field, bindingId: 'FAKE_SENTINEL' } : field
            ),
        },
    }
}

function bodyGroup(scope: Locator): Locator {
    return scope.getByRole('group', { name: 'Body', exact: true })
}

function bodyMaximum(scope: Locator): Locator {
    return bodyGroup(scope).getByLabel('Maximum length', { exact: true })
}

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-142 project ${suffix}`,
        navigateToOverview: true,
    })
}
