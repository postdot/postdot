// cspell:ignore filechooser
import { randomUUID } from 'node:crypto'

import { expect, test, type Page, type Route } from '@playwright/test'
import type { MediaReference } from '@postdot/client'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { openLanguageMenu, switchTheme } from './locale'
import { captureEvidencePath } from './support/evidence'
import {
    composerText,
    compositionSaved,
    editActiveChannel,
    openAllChannels,
    openChannel,
    replaceComposerText,
    saveButton,
} from './support/post-editor'
import { fulfillEditedJson } from './support/route'
import { createAuthenticatedProject, openPlanningList } from './support/session'
const e2eApiPort = process.env.POSTDOT_E2E_API_PORT
if (e2eApiPort === undefined) {
    throw new Error('POSTDOT_E2E_API_PORT must be set by the Playwright E2E runtime')
}
const e2eApiOrigin = `http://127.0.0.1:${e2eApiPort}`

const mediaFilename = 'postdot-e2e-pixel.png'
const editedMediaFilename = 'postdot-e2e-pixel-edited.png'
const secondMediaFilename = 'postdot-e2e-second-pixel.png'
const pickerMediaFilename = 'postdot-e2e-picker-pixel.png'
const mediaBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
)

/**
 * Waits for the composer a calendar affordance opens.
 *
 * The composer is a code-split route: the router puts the new address in place, and keeps
 * the calendar on screen, until the route's chunk arrives. A read of the composer started
 * right after the click therefore runs against a page that is not painted yet, and the
 * element expectation spends its whole budget on the chunk download. Covering the
 * navigation here waits for the page the click opens, as a person sees it.
 */
async function waitForNewPublicationComposer(page: Page) {
    await page.locator('[data-new-publication-form]').waitFor()
}

/**
 * A gate deadline: rejects after `ms` so a held route or an expected request
 * fails with this message instead of hanging until the test timeout.
 * `Promise.race` subscribes to the returned promise, so a rejection that
 * lands after the race was won elsewhere is handled, not unhandled.
 */
function rejectAfter(ms: number, message: string): Promise<never> {
    return new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error(message)), ms)
    })
}

async function mockWebcam(page: Page) {
    await page.addInitScript(() => {
        const mediaDevices = navigator.mediaDevices ?? {}
        Object.defineProperty(mediaDevices, 'getUserMedia', {
            configurable: true,
            value: async () => new MediaStream(),
        })
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: mediaDevices,
        })

        Object.defineProperty(HTMLVideoElement.prototype, 'readyState', {
            configurable: true,
            get: () => 4,
        })
        Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
            configurable: true,
            get: () => 640,
        })
        Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
            configurable: true,
            get: () => 480,
        })
        HTMLMediaElement.prototype.play = () => Promise.resolve()
    })
}

test('keeps dashboard and composer media journeys reliable', async ({ page, request }) => {
    test.setTimeout(60_000)

    await mockWebcam(page)

    const suffix = randomUUID().slice(0, 8)
    const projectName = `E2E-33 Project ${suffix}`
    const channelName = `E2E-33 Channel ${suffix}`
    const secondChannelName = `E2E-33 Second channel ${suffix}`
    const readinessResponse = await request.get(`${e2eApiOrigin}/ready`)
    expect(readinessResponse.status()).toBe(200)
    expect(await readinessResponse.json()).toMatchObject({
        status: 'ready',
        checks: { database: 'ok' },
    })

    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Set up Postdot', exact: true }).click()
    await page.getByLabel('Name').fill('E2E-33 Operator')
    await page.getByLabel('Email').fill(`e2e-33-${suffix}@postdot.local`)
    await page.getByLabel('Password', { exact: true }).fill('e2e-33-password')
    await Promise.all([
        page.waitForResponse(
            response => response.url().includes('/api/auth/sign-up/email') && response.ok()
        ),
        page.getByRole('button', { name: 'Create account', exact: true }).click(),
    ])
    await page.goto('/dashboard?projectId=none')
    await expect(page).toHaveURL(/\/dashboard\?projectId=none$/)
    await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toHaveCount(0)
    const dashboardLogo = page.locator('a[aria-label="Postdot workspace"] svg')
    await expect(dashboardLogo).toBeVisible()
    await page.goto('/dashboard?projectId=none')
    await expect(page).toHaveURL(/\/dashboard\?projectId=none$/)
    await switchTheme(page, 'light')
    await switchTheme(page, 'dark')
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'English', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    await page.getByRole('button', { name: /, account menu$/ }).click()
    await expect(page.getByText(`e2e-33-${suffix}@postdot.local`, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Show menu' }).click()
    await expect(page.getByRole('navigation', { name: 'Work navigation' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Project navigation' })).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.setViewportSize({ width: 1280, height: 720 })

    await page.getByRole('button', { name: 'Hide menu' }).click()
    await expect(page.getByRole('button', { name: 'Show menu' })).toBeVisible()
    await page.getByRole('button', { name: 'Show menu' }).click()
    await expect(page.getByRole('button', { name: 'Hide menu' })).toBeVisible()

    await page.getByRole('combobox', { name: 'Select project', exact: true }).click()
    await page.getByRole('button', { name: 'Create project', exact: true }).last().click()
    const desktopProjectForm = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(projectName)
    await desktopProjectForm.getByRole('button', { name: 'Create project', exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Select project' }).first()).toContainText(
        projectName
    )
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await page.getByRole('button', { name: 'Open notifications', exact: true }).click()
    await expect(page.locator('[role="dialog"]:not([data-slot="toast"])')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
    await expect(page.getByText('No notifications', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Open notification preferences', exact: true }).click()
    await expect(
        page.getByRole('heading', { name: 'Notification preferences', exact: true })
    ).toBeVisible()
    const failedPublicationPreference = page.getByRole('switch', {
        name: 'Failed publications: enabled',
        exact: true,
    })
    await expect(failedPublicationPreference).toBeVisible()
    await failedPublicationPreference.click()
    await expect(
        page.getByRole('switch', { name: 'Failed publications: disabled', exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Back to notifications', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: /, account menu$/ }).click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/preferences(?:\?.*)?$/)
    await page
        .getByRole('navigation', { name: 'Personal', exact: true })
        .getByRole('link', { name: 'API keys', exact: true })
        .first()
        .click()
    await expect(page).toHaveURL(/\/dashboard\/preferences\/api-keys(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'API keys', level: 1 })).toBeVisible()
    await expect(page.getByText('No API keys', { exact: true })).toBeVisible()

    const tokenName = `E2E-68 token ${suffix}`
    await page.getByRole('button', { name: 'Create an API key', exact: true }).click()
    const createTokenDialog = page.locator('[role="dialog"]:not([data-slot="toast"])')
    await expect(createTokenDialog).toBeVisible()
    await createTokenDialog.getByLabel('Name (optional)', { exact: true }).fill(tokenName)
    await createTokenDialog.getByRole('button', { name: 'Create an API key', exact: true }).click()
    await expect(
        page.getByRole('heading', { name: `API key created for ${tokenName}` })
    ).toBeVisible()
    const tokenSecret = await page.locator('code').innerText()
    expect(tokenSecret).toMatch(/^postdot_pat_[A-Za-z0-9]+$/)
    // The person is warned the key is shown once before they dismiss it.
    await expect(page.getByText(/shown again/i)).toBeVisible()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.locator('code')).toHaveCount(0)
    await expect(page.getByText(tokenName, { exact: true })).toBeVisible()

    const keyItem = page.getByRole('listitem').filter({ hasText: tokenName })
    await keyItem.getByRole('button', { name: `Manage ${tokenName}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Revoke', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Revoke this API key?' })).toBeVisible()
    await page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .getByRole('button', { name: 'Revoke', exact: true })
        .click()
    await expect(page.getByText(tokenName, { exact: true })).toHaveCount(0)

    await page.route('**/api/settings/provider-applications', route =>
        route.fulfill({
            status: 200,
            json: { applications: [], xCallbackUri: 'http://127.0.0.1/oauth/x/callback' },
        })
    )
    await page.goto('/dashboard/settings/provider-applications')
    await expect(page).toHaveURL(/\/dashboard\/settings\/provider-applications(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'Platforms', level: 1 })).toBeVisible()
    await expect(page.getByText('No platform set up yet', { exact: true })).toBeVisible()
    await page.unroute('**/api/settings/provider-applications')

    await page.goto('/dashboard')
    // A bare dashboard either redirects to the only project or lands on the
    // all-projects home, whose row opens the same Overview.
    await expect(
        page
            .getByRole('heading', { name: 'Overview', level: 1 })
            .or(page.getByRole('heading', { name: 'All projects', exact: true }))
    ).toBeVisible()
    if (!page.url().includes('/overview')) {
        await page.getByRole('link', { name: new RegExp(projectName) }).click()
    }
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()
    await expect(page.locator('[data-empty-state="network"]')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add channel', exact: true })).toBeVisible()
    await expect(page.locator('[data-calendar="reui"]')).toHaveCount(0)

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/channels$/)

    const initialAddChannelButton = page.getByRole('button', {
        name: 'Add channel',
        exact: true,
    })
    const initialChannelNameField = page.getByLabel('Channel name')
    await initialAddChannelButton.click()
    await expect(initialChannelNameField).toBeVisible()
    await expect(page.getByRole('radiogroup', { name: 'Platform', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    await page.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    await page.getByLabel('Channel name').fill(channelName)
    await page.getByRole('button', { name: 'Content rules', exact: true }).click()
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    const channelProfile = page.getByRole('radiogroup', { name: 'Platform', exact: true })
    await channelProfile.getByRole('radio', { name: 'LinkedIn', exact: true }).click()
    await page.getByLabel('Channel name').fill(secondChannelName)
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(
        page.getByRole('paragraph').filter({ hasText: secondChannelName }).first()
    ).toBeVisible()

    await page.getByRole('link', { name: 'Planning', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/calendar$/)
    const overviewCalendar = page.locator('[data-calendar="reui"]')
    await expect(overviewCalendar).toBeVisible()
    await expect(overviewCalendar.locator('[data-calendar-view="month"]')).toBeVisible()
    const todayCell = overviewCalendar.locator(
        '[data-slot="event-calendar-month-cell"][data-today="true"]'
    )
    await todayCell.hover()
    await todayCell.getByRole('button', { name: /^New post:/ }).click()
    await expect(page).toHaveURL(
        /\/dashboard\/projects\/[^/]+\/publications\/new\?date=\d{4}-\d{2}-\d{2}&time=\d{2}%3A\d{2}$/
    )
    // Today proposes nine o'clock, or the next full hour once nine has passed (ADR-103 §6).
    await waitForNewPublicationComposer(page)
    await expect(
        page.locator('[data-publication-schedule-disclosure="true"] > summary')
    ).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/calendar$/)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/channels$/)

    const projectNavigation = page.getByRole('navigation', { name: 'Project navigation' })
    await expect(
        projectNavigation.getByRole('link', { name: 'Channels', exact: true })
    ).toHaveCount(1)
    await expect(
        page.locator('[data-slot="sidebar-inner"]').getByText(channelName, { exact: true })
    ).toHaveCount(0)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new$/)

    const newPublicationEditor = page.locator('[data-new-publication-editor="true"]')
    await expect(newPublicationEditor).toBeVisible()
    await expect(newPublicationEditor.locator('[data-media-picker="true"]')).toBeVisible()

    await page.getByLabel('Content', { exact: true }).fill(`E2E-33 draft ${suffix}`)
    const draftResponse = page.waitForResponse(
        response => response.url().endsWith('/posts') && response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
    const draftResult = (await (await draftResponse).json()) as {
        publications: { id: string; postId: string; state: string }[]
    }
    expect(draftResult.publications[0]?.state).toBe('draft')
    await expect(page).toHaveURL(
        new RegExp(`/dashboard/projects/[^/]+/posts/${draftResult.publications[0]?.postId}$`)
    )
    await page
        .locator(
            `a[data-publication-edit-link][href$="/publications/${draftResult.publications[0]?.id}"]`
        )
        .click()
    // UX-774: the channel chip carries the state.
    await expect(
        page.locator('[data-channel-active]').getByText('Draft', { exact: true })
    ).toBeVisible()
    await expect(saveButton(page)).toHaveCount(0)
    await page.getByRole('link', { name: /Back to the list/ }).click()
    await page.getByRole('link', { name: 'New post', exact: true }).click()

    await page.locator('input[type="file"]').setInputFiles({
        name: mediaFilename,
        mimeType: 'image/png',
        buffer: mediaBytes,
    })

    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${mediaFilename}`) })
    ).toBeVisible()
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-picker="true"] img')
    ).toBeVisible()
    await expect(
        page.locator(
            '[data-publication-draft-preview="true"] [data-publication-preview-media="true"] img'
        )
    ).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('textbox', { name: 'Content', exact: true })).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 844 })

    const selectedMediaPreview = newPublicationEditor.locator('[data-media-preview="true"]').first()
    await selectedMediaPreview.click()
    const mediaViewer = page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .filter({ hasText: mediaFilename })
        .last()
    await expect(mediaViewer).toBeVisible()
    await expect(mediaViewer.getByRole('button', { name: 'Edit image', exact: true })).toBeVisible()
    await mediaViewer.getByRole('button', { name: 'Edit image', exact: true }).click()

    const mediaEditor = page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .filter({ hasText: mediaFilename })
        .last()
    await expect(mediaEditor).toBeVisible()
    await mediaEditor
        .getByRole('toolbar')
        .getByRole('button', { name: 'Crop', exact: true })
        .click()
    const ratios = mediaEditor.getByRole('group', { name: 'Crop ratio' })
    await ratios.getByRole('button', { name: 'Square' }).click()
    await expect(ratios.getByRole('button', { name: 'Square' })).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await mediaEditor.getByRole('button', { name: 'Rotate left', exact: true }).click()
    await expect(mediaEditor.getByRole('slider', { name: 'Straighten' })).toBeVisible()
    await mediaEditor.getByRole('button', { name: 'Apply', exact: true }).click()
    await mediaEditor.getByRole('button', { name: 'Export', exact: true }).click()
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${editedMediaFilename}`) })
    ).toBeVisible()
    await expect(mediaEditor).toHaveCount(0)

    await page.locator('input[type="file"]').setInputFiles({
        name: secondMediaFilename,
        mimeType: 'image/png',
        buffer: mediaBytes,
    })
    const selectedMediaOrder = () =>
        newPublicationEditor
            .locator('[data-media-reorderable="true"] [data-media-preview="true"]')
            .evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
    await expect(newPublicationEditor.locator('[data-media-reorderable="true"]')).toHaveCount(2)
    await expect
        .poll(selectedMediaOrder)
        .toEqual([`View ${editedMediaFilename}`, `View ${secondMediaFilename}`])
    const firstReorderable = newPublicationEditor.locator('[data-media-reorderable="true"]').first()
    const secondReorderable = newPublicationEditor.locator('[data-media-reorderable="true"]').nth(1)
    await firstReorderable.locator('[data-media-drag-handle="true"]').dragTo(secondReorderable)
    await expect
        .poll(selectedMediaOrder)
        .toEqual([`View ${secondMediaFilename}`, `View ${editedMediaFilename}`])
    await expect(newPublicationEditor.locator('[data-media-selection-preview="true"]')).toHaveCount(
        2
    )
    await newPublicationEditor
        .getByRole('button', { name: `Reorder ${secondMediaFilename}`, exact: true })
        .press('ArrowRight')
    await expect
        .poll(selectedMediaOrder)
        .toEqual([`View ${editedMediaFilename}`, `View ${secondMediaFilename}`])
    await newPublicationEditor
        .getByRole('button', { name: `Remove ${secondMediaFilename}`, exact: true })
        .click()
    await expect(
        newPublicationEditor.getByRole('button', {
            name: new RegExp(`Remove ${secondMediaFilename}`),
        })
    ).toHaveCount(0)
})

test('shows the empty media library loading state and import affordances', async ({ page }) => {
    test.slow()

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)

    let releaseLibrary!: () => void
    const heldLibrary = new Promise<void>(resolve => {
        releaseLibrary = resolve
    })
    await page.route('**/api/projects/*/media?*', async route => {
        await Promise.race([
            heldLibrary,
            rejectAfter(10_000, 'the held media library request was not released by the test'),
        ])
        await route.continue()
    })
    const libraryLoading = page.locator('[data-media-library-loading="true"]')
    try {
        await page.getByRole('link', { name: 'Media', exact: true }).click()
        await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/media$/)
        await expect(page.getByRole('heading', { name: 'Media', exact: true })).toBeVisible()
        await expect(page.locator('[data-media-dropzone="true"]')).toBeVisible()
        await expect(libraryLoading).toBeVisible()
        await expect(libraryLoading).toHaveAttribute('aria-busy', 'true')
        // The region announces the read once, and the label is spoken rather than painted:
        // the announcement is the only text, and it sits off-canvas.
        const libraryAnnouncement = page
            .locator('main [role="status"]')
            .filter({ hasText: 'Loading media…' })
        await expect(libraryAnnouncement).toHaveCount(1)
        await expect(libraryAnnouncement).toHaveCSS('position', 'absolute')
        await expect(libraryLoading.locator('[data-slot="skeleton"]')).toHaveCount(18)
        await captureEvidencePath(page, {
            path: '/tmp/postdot-media-library-loading.png',
            animations: 'disabled',
        })
    } finally {
        // Release even when a loading assertion fails, or the held request
        // strands the page in its loading state until the test timeout.
        releaseLibrary()
    }
    await page.unrouteAll({ behavior: 'wait' })
    await expect(libraryLoading).not.toBeVisible()

    await expect(page.locator('[data-media-selection-toggle="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-import-zone="true"]')).toBeVisible()
    await expect(page.locator('[data-media-drop-hint="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-library-toolbar="true"]')).toHaveCount(0)
    await expect(page.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-selection-mode-toggle="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-view-controls="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-trash-open="true"]')).toHaveCount(0)

    const headerImportButton = page
        .locator('[data-page-header="true"]')
        .getByRole('button', { name: 'Import', exact: true })
    const importMenuTrigger = page.locator('[data-media-import-menu-trigger="true"]')
    await expect(headerImportButton).toBeVisible()
    await expect(importMenuTrigger).toBeVisible()
    // One primary action per frame (SPEC-010 JRN-04): the empty state does not repeat Import.
    await expect(
        page.locator('main').getByRole('button', { name: 'Import', exact: true })
    ).toHaveCount(1)

    const [headerChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        headerImportButton.click(),
    ])
    expect(headerChooser.isMultiple()).toBe(true)

    await importMenuTrigger.click()
    await expect(page.getByRole('menuitem', { name: 'From a URL…', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Take a photo…', exact: true })).toBeVisible()
    await page.getByRole('menuitem', { name: 'From a URL…', exact: true }).click()
    const urlDialog = page.locator('[data-media-url-import-dialog="true"]')
    await expect(urlDialog).toBeVisible()
    await urlDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(urlDialog).toHaveCount(0)

    await importMenuTrigger.click()
    await page.getByRole('menuitem', { name: 'Take a photo…', exact: true }).click()
    const webcamDialog = page.locator('[data-media-webcam-dialog="true"]')
    await expect(webcamDialog).toBeVisible()
    await webcamDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(webcamDialog).toHaveCount(0)

    await page.evaluate(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(
            new File([new Uint8Array([1, 2, 3])], 'drag.png', { type: 'image/png' })
        )
        window.dispatchEvent(
            new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer })
        )
    })
    await expect(page.locator('[data-media-drop-overlay="true"]')).toBeVisible()
    await expect(page.locator('[data-media-drop-overlay="true"]')).toContainText(/drop files/i)
    await page.evaluate(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(
            new File([new Uint8Array([1, 2, 3])], 'drag.png', { type: 'image/png' })
        )
        window.dispatchEvent(
            new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer })
        )
    })
    await expect(page.locator('[data-media-drop-overlay="true"]')).toHaveCount(0)
})

test('views media in the viewer with zoom, arrows, and drags', async ({ page }) => {
    test.slow()

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const droppedMediaFilename = `postdot-e2e-dropped-${suffix}.png`

    await page.getByRole('link', { name: 'Media', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/media$/)
    await importMediaFiles(page, [mediaFilename, secondMediaFilename, droppedMediaFilename])
    await expect(page.locator('[data-media-drop-hint="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-library-toolbar="true"]')).toBeVisible()
    await expect(page.locator('[data-media-selection-mode-toggle="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-trash-open="true"]')).toBeVisible()
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toBeVisible()
    const previewImage = page
        .getByRole('button', { name: `View ${mediaFilename}`, exact: true })
        .locator('img')
    await expect(previewImage).toBeVisible()
    await expect(previewImage).toHaveAttribute('src', /[?]variant=preview$/)
    await expect
        .poll(() => previewImage.evaluate(image => (image as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0)
    await page.setViewportSize({ width: 390, height: 844 })
    const mediaToolbar = page.locator('[data-media-library-toolbar="true"]')
    // On phones the search field stays fully usable in its own row.
    await expect(mediaToolbar.locator('[data-media-search="true"]')).toBeVisible()
    // One Filter menu at every width; the condition in force shows under the toolbar.
    const filterMenu = mediaToolbar.locator('[data-filter-menu="true"]')
    await filterMenu.click()
    await page.getByRole('menuitemradio', { name: 'Documents', exact: true }).click()
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toHaveCount(0)
    const activeFilters = mediaToolbar.locator('[data-active-filters="true"]')
    await expect(activeFilters).toContainText('Documents')
    await page.setViewportSize({ width: 1280, height: 720 })
    await activeFilters.getByRole('button', { name: /^Remove filter/ }).click()
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toBeVisible()
    const mediaLibraryViewer = page.locator('[data-media-viewer="true"]')
    const droppedMediaCard = page
        .locator('[data-media-bulk-selection-card="true"]')
        .filter({ hasText: droppedMediaFilename })
    await expect(droppedMediaCard.locator('[data-media-open-trigger="true"]')).toHaveCount(0)
    await droppedMediaCard.click({ position: { x: 2, y: 2 } })
    await expect(mediaLibraryViewer).toBeVisible()
    await expect(
        mediaLibraryViewer.getByRole('button', { name: 'Enter fullscreen', exact: true })
    ).toBeVisible()
    const mediaViewerZoomOut = mediaLibraryViewer.getByRole('button', {
        name: 'Zoom out',
        exact: true,
    })
    const mediaViewerZoomIn = mediaLibraryViewer.getByRole('button', {
        name: 'Zoom in',
        exact: true,
    })
    const mediaViewerZoomReset = mediaLibraryViewer.getByRole('button', {
        name: 'Reset zoom',
        exact: true,
    })
    await expect(mediaViewerZoomOut).toBeDisabled()
    await expect(mediaViewerZoomIn).toBeEnabled()
    await mediaViewerZoomIn.click()
    await expect(mediaViewerZoomReset).toBeEnabled()
    await mediaViewerZoomReset.click()
    await expect(mediaViewerZoomReset).toBeDisabled()
    const viewerImage = mediaLibraryViewer.locator('main img').first()
    await expect(viewerImage).toHaveAttribute('src', /\/content$/)
    const viewerImageBounds = await viewerImage.boundingBox()
    expect(viewerImageBounds).not.toBeNull()
    await page.mouse.move(
        (viewerImageBounds?.x ?? 0) + (viewerImageBounds?.width ?? 0) / 2,
        (viewerImageBounds?.y ?? 0) + (viewerImageBounds?.height ?? 0) / 2
    )
    await page.mouse.wheel(0, -100)
    await mediaViewerZoomReset.click()
    await expect(mediaViewerZoomReset).toBeDisabled()
    const initialViewerFilename = await mediaLibraryViewer
        .locator('[data-slot="dialog-title"]')
        .textContent()
    await page.keyboard.press('ArrowRight')
    await expect(mediaLibraryViewer.locator('[data-slot="dialog-title"]')).not.toHaveText(
        initialViewerFilename ?? ''
    )
    await page.keyboard.press('ArrowLeft')
    await expect(mediaLibraryViewer.locator('[data-slot="dialog-title"]')).toHaveText(
        initialViewerFilename ?? ''
    )
    // Dragging the image follows the pointer: a short drag springs back to
    // the same asset, a drag past the distance threshold moves along. The
    // drag outcome is asserted on the gallery position the person sees (the
    // dialog title), never on the slide transform mid-spring: under a loaded
    // runner the frame loop stalls and a pixel poll measures the stall.
    const viewerStage = mediaLibraryViewer.locator('[data-media-viewer-image-stage="true"]')
    const viewerStageBounds = await viewerStage.boundingBox()
    expect(viewerStageBounds).not.toBeNull()
    const stageCentreX = (viewerStageBounds?.x ?? 0) + (viewerStageBounds?.width ?? 0) / 2
    const stageCentreY = (viewerStageBounds?.y ?? 0) + (viewerStageBounds?.height ?? 0) / 2
    const viewerThumbnails = mediaLibraryViewer.locator('[data-media-viewer-thumbnail="true"]')
    const thumbnailCount = await viewerThumbnails.count()
    expect(thumbnailCount).toBeGreaterThan(1)
    let initialIndex = -1
    for (let index = 0; index < thumbnailCount; index++) {
        if ((await viewerThumbnails.nth(index).getAttribute('aria-current')) === 'true') {
            initialIndex = index
            break
        }
    }
    expect(initialIndex).toBeGreaterThanOrEqual(0)
    const dragDirection = initialIndex < thumbnailCount - 1 ? -1 : 1
    await page.mouse.move(stageCentreX, stageCentreY)
    await page.mouse.down()
    await page.mouse.move(stageCentreX + dragDirection * 60, stageCentreY, { steps: 8 })
    await page.mouse.up()
    await expect(mediaLibraryViewer.locator('[data-slot="dialog-title"]')).toHaveText(
        initialViewerFilename ?? ''
    )
    await page.mouse.move(stageCentreX, stageCentreY)
    await page.mouse.down()
    await page.mouse.move(stageCentreX + dragDirection * 360, stageCentreY, { steps: 12 })
    await page.mouse.up()
    await expect(mediaLibraryViewer.locator('[data-slot="dialog-title"]')).not.toHaveText(
        initialViewerFilename ?? ''
    )
    await page.keyboard.press(dragDirection < 0 ? 'ArrowLeft' : 'ArrowRight')
    await expect(mediaLibraryViewer.locator('[data-slot="dialog-title"]')).toHaveText(
        initialViewerFilename ?? ''
    )
    await page.setViewportSize({ width: 1280, height: 720 })
    await expect(
        mediaLibraryViewer.getByRole('button', { name: 'Next media', exact: true })
    ).toBeEnabled()
    await mediaLibraryViewer.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(mediaLibraryViewer).toHaveCount(0)
})

test('searches, sorts, bulk-actions, and trashes media in the library', async ({ page }) => {
    test.slow()

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    const droppedMediaFilename = `postdot-e2e-dropped-${suffix}.png`

    await page.getByRole('link', { name: 'Media', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/media$/)
    await importMediaFiles(page, [mediaFilename, secondMediaFilename, droppedMediaFilename])
    const mediaLibraryViewer = page.locator('[data-media-viewer="true"]')
    const mediaBulkActionBar = page.locator('[data-bulk-action-bar="true"]')
    const droppedMediaCard = page
        .locator('[data-media-bulk-selection-card="true"]')
        .filter({ hasText: droppedMediaFilename })

    await page.locator('[data-sort-menu="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Oldest', exact: true }).click()
    await expect(mediaBulkActionBar).toHaveCount(0)
    await droppedMediaCard.getByRole('checkbox').check()
    await expect(droppedMediaCard).toHaveAttribute('data-media-action-selected', 'true')
    await expect(page.locator('[data-media-selection-bar="true"]')).toBeVisible()
    await droppedMediaCard.getByRole('checkbox').uncheck()
    await expect(droppedMediaCard).not.toHaveAttribute('data-media-action-selected')
    await page.getByRole('checkbox', { name: `Select ${mediaFilename}`, exact: true }).check()
    await expect(mediaBulkActionBar).toBeVisible()
    await expect(
        mediaBulkActionBar.getByRole('button', { name: 'Select all', exact: true })
    ).toBeVisible()
    await expect(
        mediaBulkActionBar.getByRole('button', { name: 'Deselect', exact: true })
    ).toBeVisible()
    await expect(
        mediaBulkActionBar.getByRole('button', { name: 'Delete', exact: true })
    ).toBeVisible()
    await expect(
        mediaBulkActionBar.getByRole('button', { name: 'Open', exact: true })
    ).toBeVisible()
    await page.getByRole('checkbox', { name: `Select ${secondMediaFilename}`, exact: true }).check()
    await expect(mediaBulkActionBar).toContainText('2 selected')
    await mediaBulkActionBar.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(mediaLibraryViewer).toBeVisible()
    await expect(mediaLibraryViewer.locator('[data-media-viewer-thumbnail="true"]')).toHaveCount(2)
    await expect(
        mediaLibraryViewer.getByRole('button', { name: 'Next media', exact: true })
    ).toBeEnabled()
    await mediaLibraryViewer.getByRole('button', { name: 'Next media', exact: true }).click()
    await expect(mediaLibraryViewer.getByText('2 of 2', { exact: true })).toHaveCount(1)
    await mediaLibraryViewer.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(mediaLibraryViewer).toHaveCount(0)
    await mediaBulkActionBar.getByRole('button', { name: 'Delete', exact: true }).click()
    const mediaBulkDeletionDialog = page.locator('[data-media-bulk-delete-dialog="true"]')
    await expect(mediaBulkDeletionDialog).toBeVisible()
    await expect(
        mediaBulkDeletionDialog.locator(
            '[data-media-bulk-delete-body="true"] [data-media-bulk-delete-preview="true"]'
        )
    ).toHaveCount(2)
    const mediaBulkDeleteConfirm = mediaBulkDeletionDialog.getByRole('button', {
        name: 'Delete',
        exact: true,
    })
    await expect(mediaBulkDeleteConfirm).toBeEnabled()
    await mediaBulkDeleteConfirm.click()
    await expect(mediaBulkDeletionDialog).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: `View ${mediaFilename}`, exact: true })
    ).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: `View ${secondMediaFilename}`, exact: true })
    ).toHaveCount(0)
    await expect(mediaBulkActionBar).toHaveCount(0)
    const mediaSearch = page.getByRole('searchbox', { name: 'Search media', exact: true })
    await expect(mediaSearch).toBeVisible()

    let releaseSearchResponse: (() => void) | undefined
    let searchRequestStarted = () => {}
    let searchResponseCompleted = () => {}
    const searchRequest = new Promise<void>(resolve => {
        searchRequestStarted = resolve
    })
    const searchResponse = new Promise<void>(resolve => {
        searchResponseCompleted = resolve
    })
    await page.route('**/api/projects/*/media*', async route => {
        const requestUrl = new URL(route.request().url())
        const isDelayedSearch = requestUrl.searchParams.get('search') === droppedMediaFilename
        if (isDelayedSearch) {
            searchRequestStarted()
            await Promise.race([
                new Promise<void>(resolve => {
                    releaseSearchResponse = resolve
                }),
                rejectAfter(10_000, 'the held search response was not released by the test'),
            ])
        }
        await route.continue()
        if (isDelayedSearch) searchResponseCompleted()
    })
    try {
        await mediaSearch.fill(droppedMediaFilename)
        await Promise.race([
            searchRequest,
            rejectAfter(10_000, 'the media search request never fired'),
        ])
        await expect(
            page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
        ).toBeVisible()
        expect(releaseSearchResponse).toBeDefined()
        releaseSearchResponse?.()
        await Promise.race([
            searchResponse,
            rejectAfter(10_000, 'the held search response never completed'),
        ])
    } finally {
        // Release even when an assertion above failed, or the held handler
        // keeps the search response (and this test) waiting on a release
        // that will never come.
        releaseSearchResponse?.()
        await page.unroute('**/api/projects/*/media*')
    }
    await mediaSearch.fill(`missing-${suffix}`)
    await expect(page.getByText('No media matches this search', { exact: true })).toBeVisible()
    await mediaSearch.fill('')
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toBeVisible()
    const mediaView = page.locator('[data-media-library-view]')
    await expect(page.locator('[data-media-view-controls="true"]')).toBeVisible()
    await expect(mediaView).toHaveAttribute('data-media-library-view', 'grid')
    await expect(page.getByRole('button', { name: 'Gallery view', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await page.getByRole('button', { name: 'Compact view', exact: true }).click()
    await expect(mediaView).toHaveAttribute('data-media-library-view', 'compact')
    await expect(page.locator('[data-media-card-layout="compact"]')).not.toHaveCount(0)
    await page.getByRole('button', { name: 'List view', exact: true }).click()
    await expect(page.locator('[data-media-library-view]')).toHaveAttribute(
        'data-media-library-view',
        'list'
    )
    await droppedMediaCard
        .getByRole('button', { name: `Actions for ${droppedMediaFilename}`, exact: true })
        .click()
    await page.getByRole('menuitem', { name: 'Information', exact: true }).click()
    const mediaInformationDialog = page.locator('[data-media-info-dialog="true"]')
    await expect(mediaInformationDialog).toBeVisible()
    await captureEvidencePath(page, {
        path: '/tmp/postdot-media-information-dark.png',
        animations: 'disabled',
    })
    await expect(mediaInformationDialog.getByText('File details', { exact: true })).toBeVisible()
    await expect(
        mediaInformationDialog.getByText('No references in this project.', { exact: true })
    ).toBeVisible()
    await mediaInformationDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await expect(mediaInformationDialog).toHaveCount(0)
    await droppedMediaCard
        .getByRole('button', { name: `Actions for ${droppedMediaFilename}`, exact: true })
        .click()
    const mediaDownload = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    expect((await mediaDownload).suggestedFilename()).toBe(droppedMediaFilename)
    await page.locator('[data-sort-menu="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Newest', exact: true }).click()
    await droppedMediaCard
        .getByRole('button', { name: `Actions for ${droppedMediaFilename}`, exact: true })
        .click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    const mediaDeletionDialog = page.locator('[data-media-delete-dialog="true"]')
    await expect(mediaDeletionDialog).toBeVisible()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(mediaDeletionDialog).toContainText(
        'stay in the trash for 1 day before being permanently deleted'
    )
    const mediaDeleteRetention = mediaDeletionDialog.locator('[data-media-delete-retention="true"]')
    await expect(mediaDeleteRetention).toBeVisible()
    await expect(
        mediaDeletionDialog.locator(
            '[data-media-delete-body="true"] [data-media-delete-preview="true"]'
        )
    ).toBeVisible()
    await expect(mediaDeletionDialog).not.toContainText('Not used')
    const mediaDeleteConfirm = mediaDeletionDialog.locator('[data-media-delete-confirm="true"]')
    await expect(mediaDeleteConfirm).toBeEnabled()
    await mediaDeleteConfirm.click()
    await expect(mediaDeletionDialog).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toHaveCount(0)
    await expect(page.locator('[data-media-library-toolbar="true"]')).toHaveCount(0)
    await expect(page.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-selection-mode-toggle="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-view-controls="true"]')).toHaveCount(0)
    await expect(page.locator('[data-media-trash-open="true"]')).toBeVisible()
    await page.getByRole('button', { name: /^Trash/ }).click()
    await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0)
    const trashCard = page
        .locator('[data-media-card-layout]')
        .filter({ hasText: droppedMediaFilename })
    await expect(trashCard).toBeVisible()
    await expect(trashCard).toContainText('Permanently deleted')
    const trashExpiry = trashCard.locator('[data-media-trash-expires-at="true"]')
    await expect(trashExpiry).toBeVisible()

    const permanentlyDeletedTrashCard = page
        .locator('[data-media-card-layout]')
        .filter({ hasText: secondMediaFilename })
    await expect(permanentlyDeletedTrashCard).toBeVisible()
    await permanentlyDeletedTrashCard
        .getByRole('button', { name: `Actions for ${secondMediaFilename}`, exact: true })
        .click()
    await page.getByRole('menuitem', { name: 'Delete permanently', exact: true }).click()
    const permanentDeletionDialog = page.locator('[data-media-permanent-delete-dialog="true"]')
    await expect(permanentDeletionDialog).toBeVisible()
    await expect(permanentDeletionDialog).toContainText(secondMediaFilename)
    await expect(permanentDeletionDialog).toContainText('can’t be restored')
    await page.setViewportSize({ width: 390, height: 844 })
    await permanentDeletionDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(permanentDeletionDialog).toHaveCount(0)
    await expect(permanentlyDeletedTrashCard).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 720 })

    await permanentlyDeletedTrashCard
        .getByRole('button', { name: `Actions for ${secondMediaFilename}`, exact: true })
        .click()
    await page.getByRole('menuitem', { name: 'Delete permanently', exact: true }).click()
    await permanentDeletionDialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(permanentDeletionDialog).toHaveCount(0)
    await expect(permanentlyDeletedTrashCard).toHaveCount(0)
    await expect(page.getByText('File permanently deleted.', { exact: true })).toBeVisible()

    await trashCard
        .getByRole('button', { name: `Actions for ${droppedMediaFilename}`, exact: true })
        .click()
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click()
    await expect(page.getByText('File restored.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back to media', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
    await expect(
        page.getByRole('button', { name: `View ${droppedMediaFilename}`, exact: true })
    ).toBeVisible()
})

test('persists mixed and media-only publications through the dashboard', async ({ page }) => {
    test.setTimeout(90_000)
    await mockWebcam(page)

    const suffix = randomUUID().slice(0, 8)
    const projectName = `E2E-33 Project ${suffix}`
    const channelName = `E2E-33 Channel ${suffix}`
    const secondChannelName = `E2E-33 Second channel ${suffix}`
    const sourceText = `E2E-33 source ${suffix}`
    const targetText = `E2E-33 target ${suffix}`
    const secondTargetText = `E2E-33 second target ${suffix}`

    const { projectId: firstProjectId } = await createAccountAndProject(page, suffix, projectName)
    await createChannel(page, channelName)
    await createChannel(page, secondChannelName, 'LinkedIn')
    await page.goto(`/dashboard/projects/${firstProjectId}/media`)
    await importMediaFiles(page, [editedMediaFilename])
    await expect(page.locator('[data-media-library-toolbar="true"]')).toHaveCount(0)

    await expect(
        page.locator('main').getByRole('button', { name: 'New post', exact: true })
    ).toHaveCount(0)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new$/)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')

    await page.getByLabel('Content', { exact: true }).fill(sourceText)
    await expect(page.getByLabel('Content', { exact: true })).toHaveText(sourceText)
    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    const mixedAttachmentLibrary = page.locator('[data-media-library="true"]')
    const mixedAttachmentSearch = mixedAttachmentLibrary.getByRole('searchbox', {
        name: 'Search media',
        exact: true,
    })
    await mixedAttachmentSearch.fill(editedMediaFilename)
    const mixedAttachmentCard = mixedAttachmentLibrary
        .locator('article')
        .filter({ hasText: editedMediaFilename })
        .first()
    await expect(mixedAttachmentCard).toHaveCount(1)
    await mixedAttachmentCard.locator('[data-media-preview="true"]').click()
    await expect(
        mixedAttachmentCard.locator('[data-media-selection-toggle="true"]')
    ).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${editedMediaFilename}`) })
    ).toBeVisible()
    await page.locator('[data-publication-schedule-disclosure="true"] > summary').click()
    // A channel published by hand names its time as the moment to publish it yourself
    // (QA1B-23), so the field no longer competes with the "Schedule" button.
    const defaultSchedule = await page
        .getByLabel('When to publish by hand', { exact: true })
        .innerText()
    await page.getByRole('button', { name: `Add ${secondChannelName}`, exact: true }).click()
    await page.getByRole('button', { name: channelName, exact: true }).click()
    await page.getByRole('textbox', { name: 'Channel content', exact: true }).fill(targetText)
    await page.getByRole('button', { name: secondChannelName, exact: true }).click()
    await expect(
        page.getByRole('button', { name: secondChannelName, exact: true })
    ).toHaveAttribute('aria-pressed', 'true')
    const deliveryDetails = page.locator('[data-publication-active-channel-settings="true"]')
    if ((await deliveryDetails.getAttribute('open')) === null) {
        await deliveryDetails.locator('summary').click()
    }
    await page.getByRole('button', { name: 'Different time for this channel', exact: true }).click()
    await expect(page.getByLabel('Channel schedule', { exact: true })).toContainText(
        defaultSchedule.trim()
    )
    await page.getByRole('textbox', { name: 'Channel content', exact: true }).fill(secondTargetText)
    const secondPublicationDelivery = page.getByRole('combobox', {
        name: 'Publishing',
        exact: true,
    })
    await secondPublicationDelivery.click()
    await page.getByRole('option', { name: 'Publish automatically', exact: true }).click()
    const channelSchedule = page.getByLabel('Channel schedule', { exact: true })
    await channelSchedule.click()
    const channelSchedulePicker = page.locator('[role="dialog"][aria-label="Date"]')
    await expect(channelSchedulePicker).toBeVisible()
    // Keep the second channel after the first channel's default round-hour slot on the same
    // day. Computing a clock-relative time before the composer opens can fall a minute earlier
    // across an hour boundary (e.g. 23:59 vs 00:00 next day), putting the second channel first
    // on the calendar and in the preview.
    const channelScheduleTime = channelSchedulePicker.locator('input[aria-label="Time"]')
    const defaultChannelTime = await channelScheduleTime.inputValue()
    await channelScheduleTime.fill(defaultChannelTime.replace(':00', ':30'))
    await channelScheduleTime.press('Tab')
    await page.keyboard.press('Escape')
    await expect(channelSchedulePicker).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('button', { name: channelName, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: secondChannelName, exact: true })).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 720 })

    const mixedResponse = page.waitForResponse(
        response => response.url().endsWith('/posts') && response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: /^Schedule on 2 channels(?:\s*(?:Ctrl|⌘)↵)?$/ }).click()
    const mixedResult = (await (await mixedResponse).json()) as { publications: { id: string }[] }
    const mixedPublicationId = mixedResult.publications[0]?.id
    if (mixedPublicationId === undefined) throw new Error('Expected a mixed publication')
    const mixedSelector = mixedResult.publications
        .map(item => `a[data-publication-edit-link="true"][href$="/publications/${item.id}"]`)
        .join(',')

    await openPlanningList(page)
    const mixedPublications = page.locator(mixedSelector)
    await expect(mixedPublications).toHaveCount(2)
    await expect(mixedPublications.first()).toHaveAttribute('data-publication-edit-link', 'true')
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    const attachmentLibrary = page.locator('[data-media-library="true"]')
    await expect(attachmentLibrary).toHaveAttribute('data-media-picker-mode', 'attach')
    await expect(attachmentLibrary.locator('[data-media-asset-actions="true"]')).toHaveCount(0)
    await expect(attachmentLibrary.locator('[data-media-attachment-scroll="true"]')).toBeVisible()
    await expect(attachmentLibrary.locator('input[id^="media-alt-"]')).toHaveCount(0)
    await expect(attachmentLibrary.locator('[data-media-library-toolbar="true"]')).toBeVisible()
    // P13: the picker keeps a search and a dense grid; the library's own filters, sorting and
    // view modes stay on the Media page.
    await expect(attachmentLibrary.locator('[data-media-view-controls="true"]')).toHaveCount(0)
    await expect(attachmentLibrary.locator('[data-filter-menu="true"]')).toHaveCount(0)
    await expect(attachmentLibrary.getByText('Attach', { exact: true })).toHaveCount(0)
    const attachmentSearch = attachmentLibrary.getByRole('searchbox', {
        name: 'Search media',
        exact: true,
    })

    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).click()
    const deviceSourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(deviceSourcePicker).toBeVisible()
    await deviceSourcePicker.locator('[data-media-source="device"]').click()
    await page.locator('input[type="file"]').setInputFiles({
        name: pickerMediaFilename,
        mimeType: 'image/png',
        buffer: mediaBytes,
    })
    await expect(attachmentLibrary).toBeVisible()
    const deviceCard = attachmentLibrary
        .locator('article')
        .filter({ hasText: pickerMediaFilename })
        .first()
    await expect(deviceCard).toBeVisible()
    await expect(deviceCard.locator('[data-media-selection-toggle="true"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${pickerMediaFilename}`) })
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    const deviceRemoveButton = page.getByRole('button', {
        name: new RegExp(`Remove ${pickerMediaFilename}`),
    })
    await expect(deviceRemoveButton).toBeVisible()
    await deviceRemoveButton.click()
    await expect(deviceRemoveButton).toHaveCount(0)

    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).click()
    const webcamSourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(webcamSourcePicker).toBeVisible()
    await webcamSourcePicker.locator('[data-media-source="webcam"]').click()
    const webcamDialog = page.locator('[data-media-webcam-dialog="true"]')
    await expect(webcamDialog).toBeVisible()
    const webcamVideo = webcamDialog.locator('video')
    await webcamVideo.dispatchEvent('loadedmetadata')
    await webcamVideo.dispatchEvent('canplay')
    const captureButton = webcamDialog.getByRole('button', { name: 'Take photo', exact: true })
    await expect(captureButton).toBeEnabled()
    await captureButton.click()
    await expect(webcamDialog).toHaveCount(0)
    await expect(attachmentLibrary).toBeVisible()
    const webcamCard = attachmentLibrary
        .locator('article')
        .filter({ hasText: /webcam-.*\.jpg/ })
        .first()
    await expect(webcamCard).toBeVisible()
    await expect(webcamCard.locator('[data-media-selection-toggle="true"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(1)
    const webcamRemoveButton = page.getByRole('button', {
        name: /^Remove webcam-.*\.jpg$/,
    })
    await expect(webcamRemoveButton).toBeVisible()
    await webcamRemoveButton.click()
    await expect(webcamRemoveButton).toHaveCount(0)

    const mediaProjectId = projectIdFromUrl(page.url())
    const mediaList = (await page.evaluate(async projectId => {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media?limit=1`)
        if (!response.ok) {
            throw new Error(`Could not load a media fixture (${response.status})`)
        }
        return response.json()
    }, mediaProjectId)) as { media: MediaReference[] }
    const urlMediaReference = mediaList.media[0]
    if (urlMediaReference === undefined) {
        throw new Error('The URL import flow requires at least one media fixture')
    }

    const urlImport = 'https://example.com/postdot-e2e-url.png'
    let requestedUrl: string | undefined
    const urlImportRoute = async (route: Route) => {
        const body = route.request().postDataJSON() as { url?: unknown }
        requestedUrl = typeof body.url === 'string' ? body.url : undefined
        await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({ status: 'ready', media: urlMediaReference }),
        })
    }
    await page.route('**/api/projects/*/media/imports/url', urlImportRoute)

    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).click()
    const urlSourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(urlSourcePicker).toBeVisible()
    await urlSourcePicker.locator('[data-media-source="url"]').click()
    await urlSourcePicker.locator('#media-source-url').fill(urlImport)
    await urlSourcePicker.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    expect(requestedUrl).toBe(urlImport)

    const urlMediaCard = attachmentLibrary
        .locator('article')
        .filter({ hasText: urlMediaReference.asset.originalFilename })
        .first()
    await expect(urlMediaCard).toBeVisible()
    await expect(urlMediaCard.locator('[data-media-selection-toggle="true"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(attachmentLibrary).toHaveCount(0)
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(0)
    await page.unroute('**/api/projects/*/media/imports/url', urlImportRoute)

    const urlImportErrorRoute = async (route: Route) => {
        await route.fulfill({
            status: 415,
            contentType: 'application/json',
            body: JSON.stringify({
                error: {
                    code: 'media_url_unsupported_type',
                    message: 'This image format is not supported.',
                },
            }),
        })
    }
    await page.route('**/api/projects/*/media/imports/url', urlImportErrorRoute)
    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).click()
    const failedUrlSourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(failedUrlSourcePicker).toBeVisible()
    await failedUrlSourcePicker.locator('[data-media-source="url"]').click()
    await failedUrlSourcePicker.locator('#media-source-url').fill(urlImport)
    await failedUrlSourcePicker.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(failedUrlSourcePicker).toBeVisible()
    await expect(
        failedUrlSourcePicker.getByText('This image format is not supported.', { exact: true })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(failedUrlSourcePicker).toHaveCount(0)
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(0)
    await page.unroute('**/api/projects/*/media/imports/url', urlImportErrorRoute)

    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    await attachmentSearch.fill(editedMediaFilename)
    const attachmentCard = attachmentLibrary
        .locator('article')
        .filter({ hasText: editedMediaFilename })
        .first()
    await expect(attachmentCard).toHaveCount(1)
    await attachmentCard.locator('[data-media-preview="true"]').click()
    await expect(attachmentCard.locator('[data-media-selection-toggle="true"]')).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(attachmentCard).toHaveAttribute('data-media-selection-active', 'true')
    await attachmentSearch.fill('')
    await page.keyboard.press('Escape')
    await expect(attachmentLibrary).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${editedMediaFilename}`) })
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    await expect(attachmentLibrary).toBeVisible()
    const reopenedAttachmentCard = attachmentLibrary
        .locator('article')
        .filter({ hasText: editedMediaFilename })
        .first()
    const reopenedMediaToggle = reopenedAttachmentCard.locator(
        '[data-media-selection-toggle="true"]'
    )
    await expect(reopenedMediaToggle).toHaveAttribute('aria-pressed', 'false')
    await reopenedMediaToggle.focus()
    await expect(reopenedMediaToggle).toBeFocused()
    await reopenedMediaToggle.press('Space')
    await expect(reopenedMediaToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${editedMediaFilename}`) })
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(
        page.locator('[data-new-publication-editor="true"] [data-media-selection-preview="true"]')
    ).toHaveCount(1)
    await expect(
        page.getByRole('button', { name: new RegExp(`Remove ${editedMediaFilename}`) })
    ).toBeVisible()
    const mediaOnlyResponse = page.waitForResponse(
        response => response.url().endsWith('/posts') && response.request().method() === 'POST'
    )
    await page.locator('button[name="publication-action"][value="schedule"]').click()
    const mediaOnlyResult = (await (await mediaOnlyResponse).json()) as {
        publications: { id: string }[]
    }
    const mediaOnlySelector = `a[data-publication-edit-link="true"][href$="/publications/${mediaOnlyResult.publications[0]!.id}"]`

    await openPlanningList(page)
    const mediaOnlyPublication = page.locator(mediaOnlySelector).first()
    await expect(mediaOnlyPublication).toBeVisible()

    await page
        .getByRole('navigation', { name: 'Planning', exact: true })
        .getByRole('link', { name: 'Calendar', exact: true })
        .click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/calendar$/)
    const calendar = page.locator('[data-calendar="reui"]')
    const calendarMonth = calendar.locator('[data-calendar-view="month"]')
    await expect(calendarMonth).toBeVisible()
    // A post draws one month entry whatever its channel count, led by whichever of its
    // publications sorts first, so the entry is found by the post's publication ids and
    // never by a channel name its neighbour cannot carry.
    const mediaOnlyCalendarEvent = calendarMonth.locator(
        mediaOnlyResult.publications
            .map(item => `[data-slot="event-calendar-event"][data-event-id="${item.id}"]`)
            .join(', ')
    )
    // Tall enough for a month cell to draw both posts of the day instead of one and a count.
    await page.setViewportSize({ width: 1280, height: 1080 })
    await expect(mediaOnlyCalendarEvent).toHaveCount(1)
    const emptyCalendarDay = calendarMonth.locator('[data-slot="event-calendar-day-add"]').first()
    await expect(emptyCalendarDay).toBeVisible()
    await emptyCalendarDay.click()
    await expect(page).toHaveURL(
        /\/dashboard\/projects\/[^/]+\/publications\/new\?date=\d{4}-\d{2}-\d{2}&time=\d{2}%3A\d{2}$/
    )
    await waitForNewPublicationComposer(page)
    await expect(
        page.locator('[data-publication-schedule-disclosure="true"] > summary')
    ).toContainText(/9:00 AM/)
    await page.goBack()
    await expect(calendarMonth).toBeVisible()
    await page.getByRole('button', { name: 'Next period', exact: true }).click()
    await expect(calendarMonth).toBeVisible()
    await page.getByRole('button', { name: 'Today', exact: true }).click()
    await expect(mediaOnlyCalendarEvent).toHaveCount(1)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('[data-calendar-view="agenda"]')).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 1080 })
    await openPlanningList(page)
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/queue$/)

    await page.reload()
    await expect(page.locator(mixedSelector).first()).toBeVisible()
    await expect(page.locator(mediaOnlySelector).first()).toBeVisible()

    await page
        .getByRole('navigation', { name: 'Planning', exact: true })
        .getByRole('link', { name: 'Calendar', exact: true })
        .click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/calendar$/)
    // The post's two channels share one month entry, led by whichever publication sorts first
    // (same time, then id), so the entry may carry either id. Late in the evening the second
    // one falls on the next day and gets its own entry: the first is the channel read below.
    const calendarEditorEvent = page
        .locator(
            mixedResult.publications
                .map(
                    item =>
                        `[data-calendar-view="month"] [data-slot="event-calendar-event"][data-event-id="${item.id}"]`
                )
                .join(', ')
        )
        .first()
    await expect(calendarEditorEvent).toBeVisible()
    const calendarLeadId = await calendarEditorEvent.getAttribute('data-event-id')
    await calendarEditorEvent.click()
    await expect(page.getByRole('heading', { name: sourceText, exact: true })).toBeVisible()
    // UX-774: the quick view draws the selected channel as its platform shows it, so a
    // channel with its own text reads that text under the post title. The channel text comes
    // from the post's editor read, one request behind the entry, and the region announces its
    // own loading state until it arrives, so this waits longer than a local render would.
    await expect(
        page
            .getByRole('region', { name: 'Content', exact: true })
            .getByText(targetText, { exact: true })
    ).toBeVisible({ timeout: 20_000 })
    await page
        .locator('[data-calendar-preview]')
        .getByRole('button', { name: 'Edit', exact: true })
        .click()
    await expect(page).toHaveURL(
        new RegExp(
            `/dashboard/projects/[^/]+/publications/${calendarLeadId}\\?date=\\d{4}-\\d{2}-\\d{2}&from=calendar&view=month$`
        )
    )
    await expect(page.getByRole('link', { name: 'Back to calendar', exact: true })).toBeVisible()

    const editedCalendarSource = `${sourceText} edited from calendar`
    // The post text is edited on "All channels"; the calendar preview reads the post text.
    const postText = await openAllChannels(page)
    const calendarDraftResponse = compositionSaved(page)
    await postText.fill(editedCalendarSource)
    await expect((await calendarDraftResponse).status()).toBe(200)
    await page.getByRole('link', { name: 'Back to calendar', exact: true }).click()
    await expect(page).toHaveURL(
        /\/dashboard\/projects\/[^/]+\/calendar\?date=\d{4}-\d{2}-\d{2}&view=month$/
    )

    await calendarEditorEvent.click()
    await expect(
        page
            .locator('[data-calendar-preview]')
            .getByRole('heading', { name: editedCalendarSource, exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    // This journey compares channel rows, so it reads the queue per channel.
    await page.goto(page.url().replace(/\/calendar(?:\?.*)?$/, '/queue?view=channels'))
    await expect(
        page.locator(
            `a[data-publication-edit-link="true"][href$="/publications/${mixedPublicationId}"]`
        )
    ).toBeVisible()

    await mixedPublications.filter({ hasText: channelName }).first().click()
    await editActiveChannel(page)
    // The edit made from the calendar changed the post text, kept as pending work (ADR-103
    // §6); each channel keeps its own text in its tab (SPEC-013).
    await expect(page.getByRole('heading', { name: editedCalendarSource, level: 1 })).toBeVisible()
    await expect(composerText(page)).toHaveText(targetText)
    await expect(await openAllChannels(page)).toHaveText(editedCalendarSource)
    await expect(await openChannel(page, secondChannelName)).toHaveText(secondTargetText)
    await expect(await openChannel(page, channelName)).toHaveText(targetText)
    const editorMediaPicker = page.locator(
        '[data-new-publication-editor="true"] [data-media-picker="true"]'
    )
    await expect(editorMediaPicker.locator('[data-media-selection-preview="true"]')).toHaveCount(1)
    await expect(editorMediaPicker.locator('input[id^="media-alt-"]')).toHaveCount(0)
    await page
        .locator('[data-editor-toolbar="true"]')
        .getByRole('button', { name: 'Add media', exact: true })
        .click()
    const editorAttachmentLibrary = page.locator('[data-media-library="true"]')
    await expect(editorAttachmentLibrary).toBeVisible()
    await expect(editorAttachmentLibrary.locator('input[id^="media-alt-"]')).toHaveCount(0)
    const editorSelectedCard = editorAttachmentLibrary
        .locator('article')
        .filter({ hasText: editedMediaFilename })
        .first()
    const editorMediaToggle = editorSelectedCard.locator('[data-media-selection-toggle="true"]')
    await expect(editorMediaToggle).toHaveAttribute('aria-pressed', 'true')
    await editorSelectedCard.locator('[data-media-preview="true"]').click()
    await expect(editorMediaToggle).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Escape')
    await expect(editorAttachmentLibrary).toHaveCount(0)
    await expect(editorMediaPicker.locator('[data-media-selection-preview="true"]')).toHaveCount(1)

    await page.setViewportSize({ width: 320, height: 844 })
    await page.setViewportSize({ width: 1280, height: 720 })

    const promotedSchedule = localDateTimeInHours(4)
    const channelSettings = page
        .locator(`[data-publication-id="${mixedPublicationId}"]`)
        .getByRole('button', { name: /: When and how$/ })
    await channelSettings.click()
    await setDateTimePicker(page, 'Publish on', promotedSchedule)
    await page.keyboard.press('Escape')
    await channelSettings.click()
    await expect(page.getByLabel('Publish on', { exact: true })).toContainText(
        formatDisplayTime(promotedSchedule)
    )
    await page.keyboard.press('Escape')
    await page.reload()
    await channelSettings.click()
    await expect(page.getByLabel('Publish on', { exact: true })).toContainText(
        formatDisplayTime(promotedSchedule)
    )
    await page.keyboard.press('Escape')

    const mixedTarget = await savedTargetContent(page)
    expect(mixedTarget.body).toBe(targetText)
    expect(mixedTarget.media).toHaveLength(1)
    const assetId = mixedTarget.media[0]?.assetId
    expect(assetId).toEqual(expect.any(String))

    await page.getByRole('link', { name: /Back to the list/ }).click()
    // Queue reads per post again: each channel is its mark, named by its accessible label.
    await mixedPublications
        .and(page.getByRole('link', { name: new RegExp(secondChannelName) }))
        .first()
        .click()
    await expect(page.getByRole('heading', { name: editedCalendarSource, level: 1 })).toBeVisible()
    await expect(composerText(page)).toHaveText(secondTargetText)
    const secondMixedTarget = await savedTargetContent(page)
    expect(secondMixedTarget.commentary).toBe(secondTargetText)
    expect(secondMixedTarget.media).toHaveLength(1)
    expect(secondMixedTarget.media[0]?.assetId).toBe(assetId)

    await page.getByRole('link', { name: /Back to the list/ }).click()
    await page.locator(mediaOnlySelector).first().click()
    await expect(
        page.getByRole('heading', { name: 'Media: 1', exact: true, level: 1 })
    ).toBeVisible()
    await editActiveChannel(page)
    // A media-only post opens with an empty editor and its media; the editor toolbar sits above
    // the attachments in every theme and width.
    const mediaOnlyEditor = page.locator('[data-new-publication-editor="true"]')
    // Hidden editor scopes keep their own toolbar; the visible one belongs to the active tab.
    const mediaToolbar = mediaOnlyEditor.locator('[data-editor-toolbar="true"]:visible')
    await expect(mediaToolbar.getByRole('button', { name: 'Add media', exact: true })).toBeVisible()
    await expect(
        mediaOnlyEditor.getByRole('button', { name: 'Add media', exact: true })
    ).toHaveCount(1)
    await expect(composerText(page)).toHaveText('')
    await page.setViewportSize({ width: 390, height: 900 })
    await expect(mediaToolbar.getByRole('button', { name: 'Add media', exact: true })).toBeVisible()
    await mediaToolbar.getByRole('button', { name: 'Add media', exact: true }).focus()
    await mediaToolbar.getByRole('button', { name: 'Add media', exact: true }).press('Enter')
    await expect(page.locator('[data-media-library="true"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(mediaOnlyEditor.locator('[data-media-selection-preview="true"]')).toHaveCount(1)

    const mediaOnlyTarget = await savedTargetContent(page)
    expect(mediaOnlyTarget.body).toBeUndefined()
    expect(mediaOnlyTarget.media).toHaveLength(1)
    expect(mediaOnlyTarget.media[0]?.assetId).toBe(assetId)

    const mediaOnlyPublicationId = new URL(page.url()).pathname.split('/').at(-1)
    if (!mediaOnlyPublicationId) throw new Error('Expected a media-only publication id')
    const readOnlyEditorRoute = `**/api/projects/${firstProjectId}/publications/${mediaOnlyPublicationId}/editor`
    await page.route(readOnlyEditorRoute, route =>
        fulfillEditedJson(route, payload => ({
            editor: {
                ...payload.editor,
                publication: { ...payload.editor.publication, state: 'published' },
            },
        }))
    )
    await page.reload()
    await expect(composerText(page)).toHaveCount(0)
    await expect(page.locator('[data-publication-preview-media="true"] img')).toHaveCount(1)
    await page.unrouteAll({ behavior: 'wait' })

    await page.getByRole('link', { name: 'Media', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/media$/)
    await expect(page.locator('[data-media-library-view]')).toHaveAttribute(
        'data-media-library-view',
        'grid'
    )
    await page.getByRole('button', { name: 'List view', exact: true }).click()
    await expect(page.locator('[data-media-library-view]')).toHaveAttribute(
        'data-media-library-view',
        'list'
    )
    await page.getByRole('button', { name: 'Compact view', exact: true }).click()
    await expect(page.locator('[data-media-library-view]')).toHaveAttribute(
        'data-media-library-view',
        'compact'
    )
    await page.reload()
    await expect(page.locator('[data-media-library-view]')).toHaveAttribute(
        'data-media-library-view',
        'compact'
    )
    const editedMediaCard = page
        .locator('[data-media-bulk-selection-card="true"]')
        .filter({ hasText: editedMediaFilename })
        .first()
    await expect(editedMediaCard).toBeVisible()
    await editedMediaCard.getByRole('checkbox').check()
    const usedMediaBulkActionBar = page.locator('[data-bulk-action-bar="true"]')
    await usedMediaBulkActionBar.getByRole('button', { name: 'Delete', exact: true }).click()
    const usedMediaBulkDeletionDialog = page.locator('[data-media-bulk-delete-dialog="true"]')
    await expect(
        usedMediaBulkDeletionDialog.locator('[data-media-bulk-delete-usage="blocked"]')
    ).toBeVisible()
    await expect(
        usedMediaBulkDeletionDialog.getByRole('button', {
            name: 'Delete',
            exact: true,
        })
    ).toBeDisabled()
    await usedMediaBulkDeletionDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(usedMediaBulkDeletionDialog).toHaveCount(0)

    const secondProjectName = `E2E-51 Second project ${suffix}`
    await page.getByRole('combobox', { name: 'Select project', exact: true }).click()
    await page.getByRole('button', { name: 'Create project', exact: true }).last().click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(secondProjectName)
    await page
        .locator('form')
        .filter({ has: page.getByRole('textbox', { name: 'Name', exact: true }) })
        .getByRole('button', { name: 'Create project', exact: true })
        .click()
    await expect(page.getByRole('combobox', { name: 'Select project' }).first()).toContainText(
        secondProjectName
    )
    const secondProjectId = projectIdFromUrl(page.url())
    expect(secondProjectId).not.toBe(firstProjectId)

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(
        page.getByRole('status').getByText(en.channels_empty_title, { exact: true })
    ).toBeVisible()
    await expect(page.getByText(channelName, { exact: true })).toHaveCount(0)

    await page.goto(`/dashboard/projects/${firstProjectId}/channels`)
    await expect(
        page.locator('#publisher-connections').getByText(secondChannelName, { exact: true })
    ).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select project' }).first()).toContainText(
        projectName
    )

    await page.goto(`/dashboard/projects/${secondProjectId}/channels`)
    await expect(
        page.getByRole('status').getByText(en.channels_empty_title, { exact: true })
    ).toBeVisible()
    await expect(page.getByText(channelName, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Select project' }).first()).toContainText(
        secondProjectName
    )
})

async function createAccountAndProject(page: Page, suffix: string, projectName?: string) {
    const resolvedProjectName = projectName ?? `E2E-33 Project ${suffix}`
    const { account, projectId } = await createAuthenticatedProject(page, {
        name: resolvedProjectName,
        navigateToOverview: true,
    })
    return { email: account.email, projectId, projectName: resolvedProjectName }
}

async function createChannel(page: Page, channelName: string, profileName?: string) {
    const projectId = projectIdFromUrl(page.url())
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: 'Add channel', exact: true }).click()
    if (profileName === undefined) {
        await page.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    }
    if (profileName !== undefined) {
        const channelProfile = page.getByRole('radiogroup', { name: 'Platform', exact: true })
        await channelProfile.getByRole('radio', { name: profileName, exact: true }).click()
    }
    await page.getByLabel('Channel name').fill(channelName)
    if (profileName === undefined)
        await page.getByRole('button', { name: 'Content rules', exact: true }).click()
    await page.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: channelName }).first()).toBeVisible()
}

async function importMediaFiles(page: Page, filenames: readonly string[]) {
    const importZone = page.locator('[data-media-import-zone="true"]')
    await expect(importZone).toBeVisible()

    for (const name of filenames) {
        await importZone.evaluate(
            (element, file) => {
                const dataTransfer = new DataTransfer()
                dataTransfer.items.add(
                    new File([Uint8Array.from(file.bytes)], file.name, { type: file.mimeType })
                )
                element.dispatchEvent(
                    new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer })
                )
            },
            { name, mimeType: 'image/png', bytes: [...mediaBytes] }
        )
        await expect(page.getByRole('button', { name: `View ${name}`, exact: true })).toBeVisible()
    }
}

interface TargetContent {
    readonly body?: string
    readonly commentary?: string
    readonly media: readonly { readonly assetId: string }[]
}

function parseTargetContent(value: string): TargetContent {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed) || !Array.isArray(parsed.media)) {
        throw new Error('The editor target did not contain a media array')
    }

    return parsed as unknown as TargetContent
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function projectIdFromUrl(value: string): string {
    const match = new URL(value).pathname.match(/^\/dashboard\/projects\/([^/]+)/)
    if (match?.[1] === undefined) {
        throw new Error(`Expected a project route, received ${value}`)
    }

    return match[1]
}

function localDateTimeInHours(hours: number) {
    const timestamp = Date.now() + hours * 60 * 60 * 1000
    const date = new Date(timestamp)
    const offset = date.getTimezoneOffset() * 60_000
    return new Date(timestamp - offset).toISOString().slice(0, 16)
}

async function setDateTimePicker(page: Page, fieldLabel: string, value: string) {
    await page.getByLabel(fieldLabel, { exact: true }).click()
    const picker = page.locator('[role="dialog"][aria-label="Date"]')
    await expect(picker).toBeVisible()
    await picker.locator(`button[data-day="${value.slice(0, 10)}"]`).click()
    const timeInput = picker.locator('input[aria-label="Time"]')
    await timeInput.fill(value.slice(11))
    await timeInput.press('Tab')
    await page.keyboard.press('Escape')
}

function formatDisplayTime(value: string) {
    const [hourValue, minute] = value.slice(11).split(':')
    const hour = Number(hourValue)
    const displayHour = hour % 12 || 12
    return `${displayHour}:${minute} ${hour >= 12 ? 'PM' : 'AM'}`
}

test('creates a two-caption image from a blank canvas and attaches it', async ({ page }) => {
    test.setTimeout(90_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix, `E2E Image Project ${suffix}`)
    await createChannel(page, `E2E Image Channel ${suffix}`)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new$/)

    const newPublicationEditor = page.locator('[data-new-publication-editor="true"]')
    await expect(newPublicationEditor).toBeVisible()
    await page.getByLabel('Content', { exact: true }).fill(`Image draft ${suffix}`)

    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    const attachmentLibrary = page.locator('[data-media-library="true"]')
    await expect(attachmentLibrary).toBeVisible()
    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).first().click()
    const sourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(sourcePicker).toBeVisible()
    await sourcePicker.locator('[data-media-source="blank-image"]').click()

    const imageEditor = page.locator('[data-image-editor="true"]')
    const canvas = imageEditor.locator('[data-image-canvas="true"]')
    await expect(canvas).toBeVisible()
    const layers = imageEditor.getByRole('list', { name: en.image_layers_label })
    const textInput = imageEditor.locator('[data-image-text-input="true"]')
    async function addText(text: string, y: number) {
        await imageEditor.locator('[data-image-tool="text"]').click()
        await canvas.click({ position: { x: 300, y } })
        await textInput.fill(text)
    }

    // Escape steps out of the text, then out of the selection, and never leaves the editor.
    await addText('Top text', 150)
    await page.keyboard.press('Escape')
    await expect(textInput).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(layers.getByRole('button', { name: 'Top text', exact: true })).toBeVisible()

    await addText('Bottom text', 400)
    await textInput.press('Control+Enter')
    await expect(layers.getByRole('listitem')).toHaveCount(2)

    const angle = imageEditor.getByRole('spinbutton', { name: en.image_rotation_label })
    await angle.fill('15')
    await angle.press('Enter')
    await expect(angle).toHaveValue('15°')
    // The keyboard is back on the page: an arrow moves the text, not the angle.
    const x = imageEditor.getByRole('spinbutton', { name: `${en.image_position_label} X` })
    const before = Number(await x.inputValue())
    await page.keyboard.press('ArrowRight')
    await expect(x).toHaveValue(String(before + 1))
    await expect(angle).toHaveValue('15°')
    await imageEditor.locator('[data-image-action="undo"]').click()
    await imageEditor.locator('[data-image-action="undo"]').click()
    await expect(angle).toHaveValue('0°')

    // A face is found by name and really arrives: the text is measured again in it.
    const width = imageEditor.getByRole('spinbutton', { name: en.image_width_label })
    const widthBefore = await width.inputValue()
    await imageEditor.getByRole('button', { name: new RegExp(`^${en.image_font_label}, `) }).click()
    await page.getByRole('searchbox', { name: en.image_font_search_label }).fill('bebas')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(
        imageEditor.getByRole('button', { name: `${en.image_font_label}, Bebas Neue` })
    ).toBeVisible()
    await expect(width).not.toHaveValue(widthBefore)

    // Any color, not only the ones on offer.
    await imageEditor
        .getByRole('button', { name: new RegExp(`^${en.image_text_color_label}`) })
        .click()
    const hex = page.getByRole('textbox', { name: en.image_color_hex_label, exact: true })
    await hex.fill('#1A7F64')
    await page.keyboard.press('Escape')
    await expect(hex).toHaveCount(0)
    await expect(
        imageEditor.getByRole('button', { name: `${en.image_text_color_label}, #1A7F64` })
    ).toBeVisible()

    await imageEditor.locator('[data-image-action="export"]').click()
    await expect(imageEditor).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Remove image\.png/ })).toBeVisible()
    await expect(
        newPublicationEditor.locator('[data-media-picker="true"] img').first()
    ).toBeVisible()
})

/** The saved channel version, read through the API: Studio itself shows no JSON. */
async function savedTargetContent(page: Page) {
    // The active channel is in the URL either way (QA2A-2): the publication path, or the
    // post page's `publicationId` search parameter after a tab pick there.
    const url = new URL(page.url())
    const [, projectId] = /\/dashboard\/projects\/([^/]+)\//.exec(url.pathname) ?? []
    const [, , pathPublicationId] =
        /\/dashboard\/projects\/([^/]+)\/publications\/([^/?]+)/.exec(url.pathname) ?? []
    const publicationId = pathPublicationId ?? url.searchParams.get('publicationId')
    const response = await page.request.get(
        `/api/projects/${projectId}/publications/${publicationId}/editor`
    )
    const { editor } = (await response.json()) as { editor: { draft: { content: unknown } } }
    return parseTargetContent(JSON.stringify(editor.draft.content))
}

test('pictures chosen at Google land in the post being written, in order, beside the typed text', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page)
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Drive pilot', profile: 'discord' },
    })
    expect(channel.ok()).toBe(true)

    const readyMedia = (id: string, filename: string) => ({
        asset: {
            id,
            projectId,
            originalFilename: filename,
            defaultAccessibilityText: null,
            editorState: null,
            state: 'ready',
            archivedAt: null,
            deletionRequestedAt: null,
            deletedAt: null,
            failureCode: null,
            failureMessage: null,
            createdByActorId: 'e2e',
            createdAt: 1,
            updatedAt: 1,
        },
        representations: [
            {
                id: `representation-${id}`,
                projectId,
                assetId: id,
                kind: 'original',
                state: 'ready',
                declaredContentType: 'image/png',
                detectedContentType: 'image/png',
                detectedFormat: 'png',
                family: 'image',
                byteSize: 68,
                sha256: null,
                width: 1,
                height: 1,
                durationMs: null,
                pageCount: null,
                isAnimated: false,
                processorId: null,
                recipeJson: null,
                failureCode: null,
                failureMessage: null,
                createdAt: 1,
                updatedAt: 1,
            },
        ],
    })
    const first = readyMedia('drive-first', 'first-from-drive.png')
    const third = readyMedia('drive-third', 'third-from-drive.png')

    let polls = 0
    await page.route(
        `**/api/projects/${projectId}/media/imports/google-drive/drive-import-1`,
        async route => {
            polls += 1
            const body =
                polls === 1
                    ? { importId: 'drive-import-1', status: 'waiting', files: [] }
                    : polls === 2
                      ? {
                            importId: 'drive-import-1',
                            status: 'copying',
                            files: [
                                {
                                    id: 'first',
                                    title: 'first-from-drive.png',
                                    status: 'copying',
                                    problem: null,
                                },
                            ],
                        }
                      : polls === 3
                        ? {
                              importId: 'drive-import-1',
                              status: 'copying',
                              files: [
                                  {
                                      id: 'first',
                                      title: 'first-from-drive.png',
                                      status: 'ready',
                                      problem: null,
                                      media: first,
                                  },
                                  {
                                      id: 'second',
                                      title: 'second-from-drive.png',
                                      status: 'copying',
                                      problem: null,
                                  },
                                  {
                                      id: 'third',
                                      title: 'third-from-drive.png',
                                      status: 'waiting',
                                      problem: null,
                                  },
                              ],
                          }
                        : {
                              importId: 'drive-import-1',
                              status: 'done',
                              files: [
                                  {
                                      id: 'first',
                                      title: 'first-from-drive.png',
                                      status: 'ready',
                                      problem: null,
                                      media: first,
                                  },
                                  {
                                      id: 'second',
                                      title: 'second-from-drive.png',
                                      status: 'failed',
                                      problem: 'too_large',
                                  },
                                  {
                                      id: 'third',
                                      title: 'third-from-drive.png',
                                      status: 'ready',
                                      problem: null,
                                      media: third,
                                  },
                              ],
                          }
            await route.fulfill({ json: body })
        }
    )
    await page.route(
        `**/api/projects/${projectId}/media/imports/google-drive/authorize`,
        async route => {
            await route.fulfill({
                json: {
                    importId: 'drive-import-1',
                    authorizationUrl:
                        'https://accounts.google.com/o/oauth2/v2/auth?state=e2e-drive&scope=https://www.googleapis.com/auth/drive.file',
                    expiresAt: Date.now() + 600_000,
                },
            })
        }
    )
    await page.context().route('https://accounts.google.com/**', route =>
        route.fulfill({
            contentType: 'text/html',
            body: '<title>Google</title><p>Google played</p><script>window.close()</script>',
        })
    )

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await replaceComposerText(page, 'Draft kept while Drive copies')
    await page.getByRole('button', { name: 'Add media', exact: true }).click()
    const attachmentLibrary = page.locator('[data-media-library="true"]')
    await expect(attachmentLibrary).toBeVisible()
    await attachmentLibrary.getByRole('button', { name: 'Import', exact: true }).first().click()
    const sourcePicker = page.locator('[data-media-source-picker="true"]')
    await expect(sourcePicker).toBeVisible()
    const driveRow = sourcePicker.locator('[data-media-source="google-drive"]')
    await expect(driveRow).toBeVisible()

    const [googleTab] = await Promise.all([page.waitForEvent('popup'), driveRow.click()])
    await expect.poll(() => googleTab.isClosed()).toBe(true)
    await expect(sourcePicker.getByRole('status')).toHaveText(
        'Choose your pictures and videos on Google, in the other tab.'
    )
    // While the import runs, the waiting sentence and the files take the
    // place of the source rows.
    await expect(driveRow).toBeHidden()
    await googleTab.close().catch(() => undefined)

    await expect(sourcePicker.getByText('first-from-drive.png')).toBeVisible()
    await expect(sourcePicker.getByText(/Too large\. The limit is/)).toBeVisible()
    await expect(sourcePicker.getByText('third-from-drive.png')).toBeVisible()
    // Settled, the rows are back to choose again and the refusal stays readable.
    await expect(driveRow).toBeVisible()

    await sourcePicker.locator('[data-slot="dialog-close"]').click()
    const previews = page.locator('[data-media-selection-preview="true"]')
    await expect(previews).toHaveCount(2)
    await expect(
        previews.nth(0).getByRole('button', { name: /Remove first-from-drive/ })
    ).toHaveCount(1)
    await expect(
        previews.nth(1).getByRole('button', { name: /Remove third-from-drive/ })
    ).toHaveCount(1)
    await expect(composerText(page)).toHaveText('Draft kept while Drive copies')
})
