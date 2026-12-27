import { randomUUID } from 'node:crypto'

import { expect, request as playwrightRequest, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

test('connects an agent from the pill with a masked quick-start prompt', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000)

    const { workspaceId } = await createAuthenticatedProject(page, {
        freshAccount: true,
        navigateToOverview: true,
        name: `E2E agent connect ${randomUUID().slice(0, 8)}`,
    })

    // While the Get started checklist guides this first run, its own Connect
    // agent row is the one entry point: the sidebar pill stands down.
    await page.goto(`/dashboard?workspaceId=${workspaceId}&projectId=none`)
    const checklist = page.getByRole('region', {
        name: 'Get started',
        exact: true,
    })
    await expect(checklist).toBeVisible()
    await expect(page.getByRole('button', { name: /Connect (your )?agent/ })).toHaveCount(0)

    // Dismissing the checklist brings the pill back as the standing entry
    // point, from the same shared checklist state, without a reload.
    await checklist.getByRole('button', { name: 'Hide this checklist', exact: true }).click()
    await expect(checklist).toHaveCount(0)

    const pill = page.getByRole('button', { name: /Connect (your )?agent/ })
    await expect(pill).toBeVisible()
    await pill.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Claude Code' }).click()
    await expect(dialog.getByRole('radio', { name: 'Claude Code' })).toBeChecked()
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()

    // Claude Code signs in with OAuth: the add command comes first and no key
    // prompt shows until the API key path is opened.
    await expect(dialog.getByText('Sign in with Postdot', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('tab', { name: 'Sign in (recommended)' })).toHaveAttribute(
        'aria-selected',
        'true'
    )
    await expect(dialog.getByText(/claude mcp add --transport http postdot/)).toBeVisible()
    await dialog.getByRole('tab', { name: 'API key' }).click()

    // The key is minted on open and the prompt starts masked.
    const promptBox = dialog.locator('pre')
    await expect(promptBox).toContainText('postdot_pat_…')
    await expect(dialog.getByRole('heading', { name: 'Claude Code' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeVisible()
    await expect(dialog.getByRole('radio', { name: /Prepares and asks/ })).toBeChecked()
    await expect(promptBox).toContainText('submit them for my approval')
    const changed = page.waitForResponse(
        response =>
            response.url().includes('/api/api-keys/') && response.request().method() === 'PATCH'
    )
    await dialog.getByRole('radio', { name: /Drafts only/ }).click()
    expect((await (await changed).json()).key).toMatchObject({
        autonomy: 'drafts',
        administration: false,
    })
    await expect(promptBox).toContainText('It cannot ask for approval')

    const maskedText = await promptBox.textContent()
    await dialog.getByRole('button', { name: 'Show full prompt' }).click()
    const fullText = await promptBox.textContent()
    const token = /postdot_pat_[A-Za-z0-9]+/.exec(fullText ?? '')?.[0]
    if (token === undefined) throw new Error('The full prompt did not contain a key')
    expect(maskedText).not.toContain(token)
    expect(maskedText).toContain('postdot_pat_…')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await dialog.getByRole('button', { name: 'Copy prompt' }).click()
    await expect(page.locator('[data-slot="toast"]')).toContainText(/copied/i)
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain(token)
    expect(copied).toContain('/mcp')
    expect(copied).toContain('list my Postdot projects')

    // Copying advances to the waiting step on its own, after the Copied state.
    await expect(dialog.getByText('Waiting for Claude Code to connect…')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Not connecting?' })).toBeVisible()

    // Simulate the agent's first call with only the copied key: a fresh
    // request context carries no session cookie, and the key alone must work.
    const origin = new URL(page.url()).origin
    const agentApi = await playwrightRequest.newContext()
    try {
        const unauthenticated = await agentApi.get(`${origin}/api/projects`)
        expect(unauthenticated.status()).toBe(401)
        const proof = await agentApi.get(`${origin}/api/projects`, {
            headers: { authorization: `Bearer ${token}`, 'user-agent': 'claude-code/2.0' },
        })
        expect(proof.status()).toBe(200)
    } finally {
        await agentApi.dispose()
    }

    await expect(dialog.getByText('Connected: Claude Code')).toBeVisible({ timeout: 15_000 })
    await captureEvidenceScreenshot(dialog, testInfo, 'agent-connect-connected.png')

    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    // A completed connection hides the pill for good.
    await expect(page.getByRole('button', { name: /Connect (your )?agent/ })).toHaveCount(0)
})
