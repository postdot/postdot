import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { composerText, openAllChannels, replaceComposerText } from './support/post-editor'
import { createAuthenticatedProject } from './support/session'

// Composer writing help: the spark stays hidden while the installation answers
// unavailable, and once available a proposal appears as a card and reaches the editor
// only when the person accepts it. The model is fixtures: the status and proposal routes
// are answered in the browser, so no provider key is needed.

interface ComposerAssistRequestBody {
    readonly action?: string
    readonly projectId?: string
    readonly scope?: unknown
    readonly field?: string
    readonly text?: string
    readonly selection?: { readonly start: number; readonly end: number }
    readonly channels?: readonly {
        readonly targetId: string
        readonly channelId: string
        readonly channelName: string
    }[]
}

interface ComposerAssistStubState {
    available: boolean
    optedOut: boolean
    failPreference: boolean
    preferenceError: string
    gate: Promise<void> | null
    readonly requests: ComposerAssistRequestBody[]
}

/**
 * Answers the writing-help routes in the browser from one shared state, so a second
 * page can turn the preference off while a proposal is still in flight on the first.
 * Proposal shapes follow the request: a selection rewrites only its slice, a title
 * rewrites the title, adapt answers one version per requested channel target.
 */
async function stubComposerAssist(page: Page, state: ComposerAssistStubState) {
    await page.route('**/api/assistant/composer-assist/status', route =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                available: state.available,
                optedOut: state.optedOut,
                usage: {},
            }),
        })
    )
    await page.route('**/api/assistant/composer-assist/preference', route => {
        if (route.request().method() !== 'PUT') return route.fallback()
        if (state.failPreference) {
            return route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: { code: 'composer_assist_failed', message: state.preferenceError },
                }),
            })
        }
        const body = route.request().postDataJSON() as { optedOut?: boolean }
        state.optedOut = body.optedOut === true
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ optedOut: state.optedOut }),
        })
    })
    await page.route('**/api/assistant/composer-assist', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        if (new URL(route.request().url()).pathname !== '/api/assistant/composer-assist')
            return route.fallback()
        const body = route.request().postDataJSON() as ComposerAssistRequestBody
        state.requests.push(body)
        const gate = state.gate
        if (gate !== null) await gate
        const text = body.text ?? ''
        let proposal: unknown
        if (body.action === 'adapt-channel') {
            proposal = {
                kind: 'adapt',
                action: 'adapt-channel',
                scope: body.scope,
                field: body.field,
                originalText: text,
                versions: (body.channels ?? []).map(channel => ({
                    targetId: channel.targetId,
                    channelId: channel.channelId,
                    channelName: channel.channelName,
                    proposedText: `${channel.channelName} version: ${text}`,
                    warnings: [],
                })),
            }
        } else if (body.field === 'title') {
            proposal = {
                kind: 'single',
                action: body.action,
                scope: body.scope,
                field: 'title',
                originalText: text,
                proposedText: 'Better title',
                warnings: [],
            }
        } else if (body.selection !== undefined) {
            const slice = text.slice(body.selection.start, body.selection.end)
            proposal = {
                kind: 'single',
                action: body.action,
                scope: body.scope,
                field: 'body',
                originalText: slice,
                proposedText: slice === 'hello' ? 'Hi' : `Improved ${slice}`,
                warnings: [],
            }
        } else {
            proposal = {
                kind: 'single',
                action: 'improve',
                scope: { kind: 'shared' },
                field: 'body',
                // The real endpoint echoes the requested text as the text replaced; the
                // fixture model may rewrite it freely, but a stale original would make
                // every fresh accept refuse against the current field text.
                originalText: text,
                proposedText: 'Improved draft text https://new.example',
                warnings: [
                    {
                        code: 'links-changed',
                        from: 'https://old.example',
                        to: 'https://new.example',
                    },
                ],
            }
        }
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(proposal),
        })
    })
}

/**
 * Opens a channel tab on the new-post composer, whose chips carry no
 * `data-channel-active` and no read view to edit out of (that marker belongs to the
 * existing-post page): the shared helper would wait forever here. The channel opens
 * straight in its editor, customized or sharing the post text.
 */
async function openNewPostChannel(page: Page, channelId: string) {
    const tab = page.locator(`[data-channel-selected-button][data-channel-id="${channelId}"]`)
    if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    return composerText(page)
}

test.use({ timezoneId: 'UTC' })

test('a proposal reaches the editor only on accept, and the spark hides when unavailable', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Composer assist ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `composer-assist-${randomUUID()}@example.test`,
    })

    const originalText = 'Draft text https://old.example'
    const proposedText = 'Improved draft text https://new.example'
    const linkWarning = en.composer_assist_warning_link_changed
        .replace('{from}', 'https://old.example')
        .replace('{to}', 'https://new.example')

    const state: ComposerAssistStubState = {
        available: false,
        optedOut: false,
        failPreference: false,
        preferenceError: '',
        gate: null,
        requests: [],
    }
    await stubComposerAssist(page, state)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    // Unavailable: no spark anywhere in the composer.
    await expect(page.getByTestId('composer-assist-body')).toHaveCount(0)
    await expect(page.getByTestId('composer-assist-title')).toHaveCount(0)

    // Available: the spark appears, the menu proposes, and nothing changes until accept.
    state.available = true
    await page.reload()
    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await editor.click()
    await editor.pressSequentially(originalText)

    const spark = page
        .getByTestId('composer-assist-body')
        .getByRole('button', { name: en.composer_assist_spark_label })
    await expect(spark).toBeVisible()
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()

    const card = page.getByTestId('composer-assist-proposal')
    await expect(card).toBeVisible()

    // The card opens on the diff: removed words struck through, inserted words underlined.
    await expect(card.locator('span.line-through').first()).toContainText('Draft')
    await expect(card.locator('span.underline').first()).toContainText('Improved')
    // The link warning names the old and the new link.
    await expect(card).toContainText(linkWarning)
    // The editor still holds the person's own text while the card is open.
    await expect(editor).toHaveText(originalText)

    // The clean view shows the proposed text alone.
    await card.getByRole('button', { name: en.composer_assist_show_clean_text }).click()
    await expect(card).toContainText(proposedText)
    await expect(card.locator('span.line-through')).toHaveCount(0)
    await card.getByRole('button', { name: en.composer_assist_show_changes }).click()
    await expect(card.locator('span.line-through').first()).toContainText('Draft')

    // Editing the text under an open proposal makes the proposal stale: accepting it
    // must leave the person's own words exactly as written.
    await editor.click()
    await page.keyboard.press('Control+End')
    await editor.pressSequentially(' changed')
    await card.getByRole('button', { name: en.composer_assist_accept }).click()
    await expect(card).toHaveCount(0)
    await expect(editor).toHaveText(`${originalText} changed`)

    // A fresh proposal against the current text still accepts normally.
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: en.composer_assist_accept }).click()
    await expect(card).toHaveCount(0)
    await expect(editor).toHaveText(proposedText)

    // Dismissing a proposal also leaves the editor untouched.
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: en.composer_assist_dismiss }).click()
    await expect(card).toHaveCount(0)
    await expect(editor).toHaveText(proposedText)
})

test('a selection rewrite splices only the selection, and the title never adapts', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Composer assist selection ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `composer-assist-selection-${randomUUID()}@example.test`,
    })
    const state: ComposerAssistStubState = {
        available: true,
        optedOut: false,
        failPreference: false,
        preferenceError: '',
        gate: null,
        requests: [],
    }
    await stubComposerAssist(page, state)
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await editor.click()
    await editor.pressSequentially('hello brave world')
    // Selects "hello": opening the spark blurs the field, and the range must survive it.
    await page.keyboard.press('Control+Home')
    for (let index = 0; index < 5; index++) await page.keyboard.press('Shift+ArrowRight')

    const spark = page
        .getByTestId('composer-assist-body')
        .getByRole('button', { name: en.composer_assist_spark_label })
    await expect(spark).toBeVisible()
    await spark.click()
    // Adapt rewrites whole channel bodies: with a selection it is not offered at all.
    await expect(
        page.getByRole('menuitem', { name: en.composer_assist_adapt_channel })
    ).toHaveCount(0)
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()

    const card = page.getByTestId('composer-assist-proposal')
    await expect(card).toBeVisible()
    const selectionRequest = state.requests.at(-1)
    expect(selectionRequest?.projectId).toBe(projectId)
    expect(selectionRequest?.field).toBe('body')
    expect(selectionRequest?.text).toBe('hello brave world')
    expect(selectionRequest?.selection).toEqual({ start: 0, end: 5 })
    await expect(editor).toHaveText('hello brave world')
    await card.getByRole('button', { name: en.composer_assist_accept }).click()
    await expect(card).toHaveCount(0)
    await expect(editor).toHaveText('Hi brave world')

    // The title spark rewrites the title only, and offers no adapt either.
    const title = page.getByLabel(en.builder_title_optional, { exact: true })
    await title.fill('Release title')
    const titleSpark = page
        .getByTestId('composer-assist-title')
        .getByRole('button', { name: en.composer_assist_spark_label })
    await expect(titleSpark).toBeVisible()
    await titleSpark.click()
    await expect(
        page.getByRole('menuitem', { name: en.composer_assist_adapt_channel })
    ).toHaveCount(0)
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()
    await expect(card).toBeVisible()
    const titleRequest = state.requests.at(-1)
    expect(titleRequest?.projectId).toBe(projectId)
    expect(titleRequest?.field).toBe('title')
    expect(titleRequest?.selection).toBeUndefined()
    await card.getByRole('button', { name: en.composer_assist_accept }).click()
    await expect(card).toHaveCount(0)
    await expect(title).toHaveValue('Better title')
    await expect(editor).toHaveText('Hi brave world')
})

test('writing help turns off and back on in personal settings, and late answers drop', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Composer assist preference ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `composer-assist-preference-${randomUUID()}@example.test`,
    })
    const state: ComposerAssistStubState = {
        available: true,
        optedOut: false,
        failPreference: false,
        preferenceError: '',
        gate: null,
        requests: [],
    }
    await stubComposerAssist(page, state)
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    const editor = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await editor.click()
    await editor.pressSequentially('Draft text')

    const sparkButton = page
        .getByTestId('composer-assist-body')
        .getByRole('button', { name: en.composer_assist_spark_label })

    // A failed save changes nothing: the error speaks, the spark stays.
    state.failPreference = true
    state.preferenceError = 'Preference save failed in this test'
    await sparkButton.click()
    await page.getByRole('menuitem', { name: en.composer_assist_turn_off }).click()
    await expect(page.getByRole('alert').filter({ hasText: state.preferenceError })).toBeVisible()
    await expect(sparkButton).toBeVisible()

    // A saved opt-out hides every spark, composer included.
    state.failPreference = false
    await sparkButton.click()
    await page.getByRole('menuitem', { name: en.composer_assist_turn_off }).click()
    await expect(page.getByTestId('composer-assist-body')).toHaveCount(0)
    await expect(page.getByTestId('composer-assist-title')).toHaveCount(0)

    // Personal settings is where writing help turns back on, sparks still hidden.
    await page.goto('/dashboard/preferences')
    // The Base UI switch renders a hidden checkbox under the same label; the switch
    // role is the control a person operates, so locate that one.
    const writingHelpSwitch = page.getByRole('switch', {
        name: en.composer_assist_settings_enabled,
        exact: true,
    })
    await expect(writingHelpSwitch).toBeVisible()
    await expect(writingHelpSwitch).not.toBeChecked()
    await writingHelpSwitch.click()
    await expect(writingHelpSwitch).toBeChecked()

    // A proposal requested before opting out elsewhere never lands afterwards. Returning
    // to the composer restores the draft autosaved above, so replace its text outright
    // instead of typing after it.
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await replaceComposerText(page, 'Late draft text')
    let releaseLate!: () => void
    state.gate = new Promise<void>(resolve => {
        releaseLate = resolve
    })
    await sparkButton.click()
    await page.getByRole('menuitem', { name: en.composer_assist_improve_label }).click()

    const other = await page.context().newPage()
    await stubComposerAssist(other, state)
    await other.goto('/dashboard/preferences')
    const otherSwitch = other.getByRole('switch', {
        name: en.composer_assist_settings_enabled,
        exact: true,
    })
    await expect(otherSwitch).toBeChecked()
    await otherSwitch.click()
    await expect(otherSwitch).not.toBeChecked()

    releaseLate()
    await page.waitForResponse(
        response =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname === '/api/assistant/composer-assist' &&
            response.ok()
    )
    await expect(page.getByTestId('composer-assist-proposal')).toHaveCount(0)
    await expect(editor).toHaveText('Late draft text')
    await expect(page.getByTestId('composer-assist-body')).toHaveCount(0)
    await other.close()
})

test('adapt writes each channel version, and a stale accept-all writes nothing', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const alphaName = `Adapt alpha ${suffix}`
    const betaName = `Adapt beta ${suffix}`
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Composer assist adapt ${suffix}`,
        freshAccount: true,
        email: `composer-assist-adapt-${randomUUID()}@example.test`,
    })

    const channelIds: string[] = []
    for (const name of [alphaName, betaName]) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name },
        })
        expect(response.status()).toBe(201)
        channelIds.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }

    const state: ComposerAssistStubState = {
        available: true,
        optedOut: false,
        failPreference: false,
        preferenceError: '',
        gate: null,
        requests: [],
    }
    await stubComposerAssist(page, state)
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    // The composer pre-selects the first active channel on its single placeholder
    // target, so that channel is already a destination before any click; add whichever
    // of the two is still only available. The chips mount while the server draft read
    // is still in flight and the form stays hidden until it lands, so wait for one of
    // the two states to be visible before branching on it: a snapshot taken in that
    // window reads the preselected channel as not visible and clicks an available
    // chip that never renders for it.
    await expect(page.locator('[data-channel-selected-button]')).toHaveCount(1)
    for (const channelId of channelIds) {
        const selected = page.locator(
            `[data-channel-selected-button][data-channel-id="${channelId}"]`
        )
        const available = page.locator(`[data-channel-available][data-channel-id="${channelId}"]`)
        await selected.or(available).waitFor()
        if (!(await selected.isVisible())) await available.click()
        await expect(selected).toBeVisible()
    }
    // Visit both channel editors so their scopes render with real target ids.
    await openNewPostChannel(page, channelIds[0] as string)
    await openNewPostChannel(page, channelIds[1] as string)
    await openAllChannels(page)
    const domScopeIds = await page
        .locator('[data-editor-scope]')
        .evaluateAll(elements => elements.map(element => element.getAttribute('data-editor-scope')))

    await replaceComposerText(page, 'Shared announcement')
    const spark = page
        .getByTestId('composer-assist-body')
        .getByRole('button', { name: en.composer_assist_spark_label })
    await expect(spark).toBeVisible()
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_adapt_channel }).click()

    const card = page.getByTestId('composer-assist-proposal')
    await expect(card).toBeVisible()
    await expect(card).toContainText(alphaName)
    await expect(card).toContainText(betaName)

    // The request carries the project and the real composition targets.
    const adaptRequest = state.requests.at(-1)
    expect(adaptRequest?.action).toBe('adapt-channel')
    expect(adaptRequest?.projectId).toBe(projectId)
    expect(adaptRequest?.field).toBe('body')
    expect(adaptRequest?.text).toBe('Shared announcement')
    expect(adaptRequest?.selection).toBeUndefined()
    expect(adaptRequest?.channels).toHaveLength(2)
    expect(new Set((adaptRequest?.channels ?? []).map(channel => channel.channelId))).toEqual(
        new Set(channelIds)
    )
    const targetIds = (adaptRequest?.channels ?? []).map(channel => channel.targetId)
    expect(new Set(targetIds).size).toBe(2)
    for (const targetId of targetIds) expect(domScopeIds).toContain(targetId)

    await card.getByRole('button', { name: en.composer_assist_accept_all, exact: true }).click()
    await expect(card).toHaveCount(0)
    const alphaText = `${alphaName} version: Shared announcement`
    const betaText = `${betaName} version: Shared announcement`
    await expect(await openNewPostChannel(page, channelIds[0] as string)).toHaveText(alphaText)
    await expect(await openNewPostChannel(page, channelIds[1] as string)).toHaveText(betaText)
    await expect(await openAllChannels(page)).toHaveText('Shared announcement')

    // Both channels now hold their own words, so a fresh adapt from the shared text
    // is stale for every version: accept-all refuses whole and writes nothing.
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_adapt_channel }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: en.composer_assist_accept_all, exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(
        page.getByRole('alert').filter({ hasText: en.composer_assist_failed })
    ).toBeVisible()
    await expect(await openNewPostChannel(page, channelIds[0] as string)).toHaveText(alphaText)
    await expect(await openNewPostChannel(page, channelIds[1] as string)).toHaveText(betaText)

    // Accepting one stale version refuses too and leaves the other version untouched.
    await openAllChannels(page)
    await spark.click()
    await page.getByRole('menuitem', { name: en.composer_assist_adapt_channel }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: en.composer_assist_accept, exact: true }).first().click()
    await expect(card).toHaveCount(0)
    await expect(await openNewPostChannel(page, channelIds[0] as string)).toHaveText(alphaText)
    await expect(await openAllChannels(page)).toHaveText('Shared announcement')
})
