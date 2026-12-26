import { randomUUID } from 'node:crypto'

import { expect, test, type Locator, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { switchTheme } from './locale'
import { expectNoAccessibilityViolations } from './support/accessibility'
import { createAuthenticatedProject } from './support/session'
test('creates and edits user-owned API keys with bounded project and action access', async ({
    page,
}) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    const projectName = `E2E-137 project ${suffix}`
    const projectId = await createAccountAndProject(page, suffix, projectName)

    // The dashboard settles its project data right after creation; open the menu once it holds.
    await expect(async () => {
        await page.getByRole('button', { name: /, account menu$/ }).click()
        await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toBeVisible({
            timeout: 1_000,
        })
    }).toPass()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?.*)?$/)
    await page
        .getByRole('navigation', { name: 'Personal', exact: true })
        .getByRole('link', { name: 'API keys', exact: true })
        .first()
        .click()
    await expect(page).toHaveURL(/\/dashboard\/preferences\/api-keys(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'API keys', exact: true })).toBeVisible()
    await expect(page.getByText('No API keys', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Create an API key', exact: true }).click()
    const allProjectsDialog = page.getByRole('dialog')
    await expect(allProjectsDialog.getByText('Projects', { exact: true })).toBeVisible()
    await expect(allProjectsDialog.getByText('Projects :', { exact: true })).toHaveCount(0)
    // Nothing is given silently: the person starts from asking, without administration.
    await expect(
        allProjectsDialog.getByRole('radio', { name: new RegExp(en.agent_autonomy_asks_label) })
    ).toBeChecked()
    const administration = allProjectsDialog.getByRole('switch', {
        name: en.agent_administration_label,
    })
    await expect(administration).not.toBeChecked()
    await administration.click()
    await expect(
        allProjectsDialog.getByText(en.api_keys_anti_escalation_notice, { exact: true })
    ).toBeVisible()
    await administration.click()
    await expect(allProjectsDialog.getByRole('radio', { name: 'All projects' })).toBeChecked()
    await allProjectsDialog.getByLabel('Name (optional)', { exact: true }).fill('Retry key')
    const keyEndpoint = '**/api/api-keys'
    await page.route(keyEndpoint, async route => {
        if (route.request().method() === 'POST')
            await route.fulfill({ status: 503, json: { error: 'internal_error' } })
        else await route.continue()
    })
    await allProjectsDialog.getByRole('button', { name: 'Create an API key', exact: true }).click()
    await expect(allProjectsDialog.getByRole('alert')).toBeVisible()
    await expect(allProjectsDialog.getByLabel('Name (optional)', { exact: true })).toHaveValue(
        'Retry key'
    )
    await page.unroute(keyEndpoint)
    await allProjectsDialog.getByLabel('Name (optional)', { exact: true }).fill('')
    await submitCreateKey(allProjectsDialog, page)

    const generatedKeyHeading = page.getByRole('heading', {
        name: /^API key created/,
    })
    await expect(generatedKeyHeading).toBeVisible()
    const generatedName = (await generatedKeyHeading.textContent())?.replace(
        /^API key created for /,
        ''
    )
    await page.context().grantPermissions(['clipboard-write'])
    await page.getByRole('button', { name: 'Copy API key', exact: true }).click()
    await expect(page.getByRole('button', { name: 'API key copied', exact: true })).toBeVisible()
    const copiedToast = page.locator('[data-slot="toast"]')
    await expect(copiedToast).toContainText(/copied/i)
    await page.keyboard.press('F6')
    await copiedToast.getByRole('button', { name: 'Dismiss message', exact: true }).click()
    await expect(copiedToast).toHaveCount(0)
    // Leaving before Done drops the shown-once key for good: a reload must
    // not resurrect the banner or the token.
    const shownToken = (await page.locator('code').first().textContent())?.trim()
    if (shownToken === undefined || shownToken === '')
        throw new Error('The created API key token was not rendered')
    // A back-forward-cache restore must drop it too. The persisted
    // pageshow is the proof (a reload remounts either way); the reload
    // below is a second guard.
    await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    )
    await expect(generatedKeyHeading).toHaveCount(0)
    await expect(page.getByText(en.api_keys_show_once, { exact: true })).toHaveCount(0)
    await expect(page.getByText(shownToken, { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(generatedKeyHeading).toHaveCount(0)
    await expect(page.getByText(en.api_keys_show_once, { exact: true })).toHaveCount(0)
    await expect(page.getByText(shownToken, { exact: true })).toHaveCount(0)
    if (generatedName === undefined) throw new Error('The generated API key name was not rendered')
    await expect(page.getByText(generatedName, { exact: true })).toBeVisible()
    await expect(page.getByText('Sensitive', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Elevated', { exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: 'Create an API key', exact: true }).click()
    const selectedProjectsDialog = page.getByRole('dialog')
    const selectedProjectsRadio = selectedProjectsDialog.getByRole('radio', {
        name: 'Only selected projects',
    })
    await selectedProjectsRadio.check()
    await expect(selectedProjectsRadio).toBeChecked()

    const projectPicker = selectedProjectsDialog.getByRole('combobox', {
        name: 'Choose projects',
        exact: true,
    })
    await projectPicker.click()
    await page.getByRole('option', { name: projectName, exact: true }).click()
    await expect(projectPicker).toContainText(projectName)
    await page.keyboard.press('Escape')

    const selectedActionsRadio = selectedProjectsDialog.getByRole('radio', {
        name: 'Only selected actions',
    })
    await selectedActionsRadio.check()
    await expect(selectedProjectsDialog.getByText('Sensitive', { exact: true })).toHaveCount(0)
    await expect(selectedProjectsDialog.getByText('Elevated', { exact: true })).toHaveCount(0)
    // The list opens on what the level gave, ready to be adjusted.
    await expect(
        selectedProjectsDialog.getByRole('checkbox', { name: 'Read project data' })
    ).toBeChecked()
    for (const label of [
        en.api_keys_action_manage_publications,
        en.api_keys_action_manage_media,
        en.api_keys_action_read_notifications_title,
        en.guideline_cap_read,
    ])
        await selectedProjectsDialog.getByRole('checkbox', { name: label, exact: true }).uncheck()
    await selectedProjectsDialog
        .getByRole('checkbox', { name: 'Manage channels and profiles' })
        .check()
    await submitCreateKey(selectedProjectsDialog, page)

    await expect(generatedKeyHeading).toBeVisible()
    const limitedKeyName = (await generatedKeyHeading.textContent())?.replace(
        /^API key created for /,
        ''
    )
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    if (limitedKeyName === undefined) throw new Error('The limited API key name was not rendered')
    const limitedRow = page.locator('li').filter({ hasText: limitedKeyName })
    await expect(limitedRow.getByText(/1 project/)).toBeVisible()
    await expect(
        limitedRow.getByText(en.api_keys_action_access_selected, { exact: true })
    ).toBeVisible()
    await expect(
        limitedRow.getByRole('button', {
            name: /Limited to: Read project data, Manage channels and profiles/,
        })
    ).toBeVisible()

    const limitedKey = page.locator('li').filter({ hasText: limitedKeyName })
    // Rare key actions live in the row menu.
    await limitedKey.getByRole('button', { name: `Manage ${limitedKeyName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Edit actions', exact: true }).click()
    const editActionsDialog = page.getByRole('dialog')
    await expect(
        editActionsDialog.getByRole('checkbox', { name: 'Read project data' })
    ).toBeChecked()
    await editActionsDialog.getByRole('checkbox', { name: 'Read project data' }).uncheck()
    await editActionsDialog
        .getByRole('checkbox', { name: 'Prepare and manage publications' })
        .check()
    await editActionsDialog.getByRole('button', { name: 'Save actions' }).click()
    await expect(limitedKey.getByText(en.agent_autonomy_asks_label, { exact: true })).toBeVisible()
    await expect(
        limitedKey.getByRole('button', {
            name: /Limited to: Prepare and manage publications, Manage channels and profiles/,
        })
    ).toBeVisible()

    await expectNoAccessibilityViolations(page)
    await switchTheme(page, 'dark')
    await expectNoAccessibilityViolations(page)
    await page.setViewportSize({ width: 1280, height: 844 })
    await page.route('**/api/api-keys', route =>
        route.fulfill({ status: 503, json: { error: 'internal_error' } })
    )
    await page.reload()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByText(en.api_keys_loading, { exact: true })).toHaveCount(0)
    await page.unroute('**/api/api-keys')
    await page.getByRole('button', { name: en.common_retry, exact: true }).click()
    await expect(page.getByText(limitedKeyName, { exact: true })).toBeVisible()
    const projectRoute = `/dashboard/projects/${projectId}/overview`
    await page.goto(projectRoute)
    await expect(page).toHaveURL(new RegExp(`${projectRoute}$`))
})

test('API key dialogs open from a phone viewport', async ({ page }) => {
    test.setTimeout(120_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix, `Phone project ${suffix}`)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.goto('/dashboard/preferences/api-keys')
    await expect(page.getByRole('heading', { name: fr.api_keys_title, exact: true })).toBeVisible()

    await page.getByRole('button', { name: fr.api_keys_create, exact: true }).click()
    const createDialog = page.getByRole('dialog')
    await expect(
        createDialog.getByRole('heading', { name: fr.api_keys_create, exact: true })
    ).toBeVisible()
    await createDialog.getByRole('button', { name: fr.common_cancel, exact: true }).click()
    await expect(createDialog).toHaveCount(0)

    await page.getByRole('button', { name: fr.agent_connect_title, exact: true }).click()
    const wizard = page.getByRole('dialog')
    await expect(wizard.getByText(fr.agent_connect_pick_agent, { exact: true })).toBeVisible()
    // Continue is disabled until a tile is picked, and says why on screen.
    await expect(wizard.getByText(fr.agent_connect_choose_first, { exact: true })).toBeVisible()
    await expect(
        wizard.getByRole('button', { name: fr.common_continue, exact: true })
    ).toBeDisabled()
})

// A real phone tap is a raw pointer press at the control centre, with no
// actionability wait: after a fresh phone load and drawer navigation, the
// API keys header buttons, the password pencil and the Groups tab must all
// answer it (settings-29).
test('phone raw taps open the API keys, password and groups controls', async ({ page }) => {
    test.setTimeout(180_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix, `Raw tap project ${suffix}`)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.goto('/')
    await expect(page.locator('[data-slot="sidebar-trigger"]').first()).toBeVisible()

    const trigger = page.locator('[data-slot="sidebar-trigger"]').first()
    await rawTap(page, trigger)
    const settingsLink = page.getByRole('link', { name: fr.nav_settings, exact: true })
    await expect(settingsLink).toBeVisible({ timeout: 15_000 })
    await rawTap(page, settingsLink)
    // The drawer backdrop leaves with its close animation; a tap before it
    // unmounts lands on the backdrop, exactly like a fast human tap.
    await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCount(0)
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?|$)/)

    await rawTap(page, trigger)
    const apiKeysLink = page.getByRole('link', { name: fr.api_keys_title, exact: true })
    await expect(apiKeysLink).toBeVisible({ timeout: 15_000 })
    await rawTap(page, apiKeysLink)
    await expect(page.getByRole('heading', { name: fr.api_keys_title, exact: true })).toBeVisible()

    await rawTap(page, page.getByRole('button', { name: fr.api_keys_create, exact: true }))
    await expect(
        page.getByRole('dialog').getByRole('heading', { name: fr.api_keys_create, exact: true })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await rawTap(page, page.getByRole('button', { name: fr.agent_connect_title, exact: true }))
    await expect(page.getByText(fr.agent_connect_pick_agent, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.goto('/dashboard/preferences/account')
    const pencil = page.getByRole('button', { name: fr.account_change_password, exact: true })
    await expect(pencil).toBeVisible()
    await rawTap(page, pencil)
    await expect(
        page
            .getByRole('dialog')
            .getByRole('heading', { name: fr.account_change_password, exact: true })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.goto('/dashboard/settings/workspace/people')
    await expect(
        page.getByRole('heading', { name: fr.access_workspace_title, exact: true }).first()
    ).toBeVisible()
    const groupsTab = page.getByRole('tab', {
        name: fr.access_workspace_groups_title,
        exact: true,
    })
    await expect(groupsTab).toBeVisible()
    await rawTap(page, groupsTab)
    await expect(groupsTab).toHaveAttribute('aria-selected', 'true')
})

// The drawer closes on navigation while its backdrop fades out. A tap that
// lands during that exit must reach the new page, not the fading backdrop:
// navigation has committed and the backdrop is on its way to invisible, so
// it must not intercept (settings-29 verify-03). The ending transition is
// stretched for this test so the tap deterministically lands inside the
// ending window instead of racing the 200 ms animation; without the stretch
// this same tap is swallowed by the backdrop for the length of the fade.
test('phone tap right after drawer navigation reaches the new page', async ({ page }) => {
    test.setTimeout(180_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix, `Raw tap project ${suffix}`)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.goto('/dashboard/preferences')
    await expect(page.locator('[data-slot="sidebar-trigger"]').first()).toBeVisible()
    await page.addStyleTag({
        content: '[data-ending-style] { transition-duration: 3000ms !important; }',
    })

    const trigger = page.locator('[data-slot="sidebar-trigger"]').first()
    await rawTap(page, trigger)
    const apiKeysLink = page.getByRole('link', { name: fr.api_keys_title, exact: true })
    await expect(apiKeysLink).toBeVisible({ timeout: 15_000 })
    // Let the opening finish first: interrupting it would shorten the exit
    // transition (CSS reversing adjustment) and shrink the ending window.
    await expect
        .poll(
            async () =>
                page.locator('[role="dialog"]').evaluate(el => getComputedStyle(el).opacity),
            { timeout: 15_000 }
        )
        .toBe('1')
    await rawTap(page, apiKeysLink)
    await expect(page.getByRole('heading', { name: fr.api_keys_title, exact: true })).toBeVisible()

    // No wait for the backdrop to unmount: tap the create button centre now,
    // while the drawer is still fading out over the new page.
    await rawTap(page, page.getByRole('button', { name: fr.api_keys_create, exact: true }))
    await expect(
        page.getByRole('dialog').getByRole('heading', { name: fr.api_keys_create, exact: true })
    ).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
})

// rc-settings-08: after drawer navigation at phone width, the connect
// wizard must answer raw centre taps all the way to the waiting step, and
// the waiting footer controls must not overlap each other.
test('phone raw taps advance the connect wizard after drawer navigation', async ({ page }) => {
    test.setTimeout(180_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix, `Wizard tap project ${suffix}`)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'fr'))
    await page.goto('/')
    await expect(page.locator('[data-slot="sidebar-trigger"]').first()).toBeVisible()

    const trigger = page.locator('[data-slot="sidebar-trigger"]').first()
    await rawTap(page, trigger)
    const settingsLink = page.getByRole('link', { name: fr.nav_settings, exact: true })
    await expect(settingsLink).toBeVisible({ timeout: 15_000 })
    await rawTap(page, settingsLink)
    await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCount(0)
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?|$)/)

    await rawTap(page, trigger)
    const apiKeysLink = page.getByRole('link', { name: fr.api_keys_title, exact: true })
    await expect(apiKeysLink).toBeVisible({ timeout: 15_000 })
    await rawTap(page, apiKeysLink)
    await expect(page.getByRole('heading', { name: fr.api_keys_title, exact: true })).toBeVisible()

    await rawTap(page, page.getByRole('button', { name: fr.agent_connect_title, exact: true }))
    const wizard = page.getByRole('dialog')
    await expect(wizard.getByText(fr.agent_connect_pick_agent, { exact: true })).toBeVisible()

    await rawTap(page, wizard.getByRole('radio', { name: 'Claude Code', exact: true }))
    const continueButton = wizard.getByRole('button', { name: fr.common_continue, exact: true })
    await expect(continueButton).toBeEnabled()
    await rawTap(page, continueButton)
    await expect(
        wizard.getByRole('button', { name: fr.agent_connect_change, exact: true })
    ).toBeVisible()

    const wizardBox = await wizard.boundingBox()
    if (wizardBox === null) throw new Error('The wizard dialog has no bounding box')
    expect(wizardBox.y).toBeGreaterThanOrEqual(0)
    expect(wizardBox.y + wizardBox.height).toBeLessThanOrEqual(844)

    await rawTap(page, continueButton)
    await expect(
        wizard.getByRole('button', { name: fr.agent_connect_check_now, exact: true })
    ).toBeVisible()

    const footerOverlap = await wizard.evaluate(dialog => {
        const link = [...dialog.querySelectorAll('a')].find(element =>
            (element.textContent ?? '').includes('guide')
        )
        const button = [...dialog.querySelectorAll('button')].find(element =>
            (element.textContent ?? '').includes('vérifier')
        )
        if (!link || !button) throw new Error('Waiting footer controls are missing')
        const a = link.getBoundingClientRect()
        const b = button.getBoundingClientRect()
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    })
    expect(footerOverlap).toBe(false)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
})

async function rawTap(page: Page, locator: Locator) {
    await expect(locator).toBeVisible()
    // A route commit can detach the node between the visibility check and
    // the box read; read it again once the settled node is back.
    let box = await locator.boundingBox()
    if (box === null) {
        await expect(locator).toBeVisible()
        box = await locator.boundingBox()
    }
    if (box === null) throw new Error('The raw tap target has no bounding box')
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

async function submitCreateKey(dialog: Locator, page: Page) {
    const responsePromise = page.waitForResponse(
        response =>
            response.url().endsWith('/api/api-keys') && response.request().method() === 'POST'
    )
    await dialog.getByRole('button', { name: 'Create an API key', exact: true }).click()
    const response = await responsePromise
    if (response.status() !== 201) {
        throw new Error(`API key creation failed (${response.status()}): ${await response.text()}`)
    }
}

async function createAccountAndProject(
    page: Page,
    suffix: string,
    projectName: string
): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        accountName: `E2E-137 owner ${suffix}`,
        email: `e2e-137-${suffix}@postdot.local`,
        password: 'e2e-137-owner-password',
        name: projectName,
        navigateToOverview: true,
    })
    return projectId
}
