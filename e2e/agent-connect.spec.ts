import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

test('connects an agent from the pill with a masked quick-start prompt', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000)

    await createAuthenticatedProject(page, {
        freshAccount: true,
        navigateToOverview: true,
        name: `E2E agent connect ${randomUUID().slice(0, 8)}`,
    })

    const pill = page.getByRole('button', { name: 'Connect your agent', exact: true })
    await expect(pill).toBeVisible()
    await pill.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Claude Code' }).click()
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()

    // The key is minted on entry and the prompt starts masked.
    const promptBox = dialog.locator('pre')
    await expect(promptBox).toContainText('postdot_pat_…')
    await expect(dialog.getByText('Let it publish for you')).toBeVisible()

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await dialog.getByRole('button', { name: 'Copy prompt' }).click()
    await expect(page.locator('[data-slot="toast"]')).toContainText('Prompt copied')
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    const token = /postdot_pat_[A-Za-z0-9]+/.exec(copied)?.[0]
    if (token === undefined) throw new Error('The copied prompt did not contain a key')
    expect(copied).toContain('/mcp')
    expect(copied).toContain('list my Postdot projects')
    await expect(promptBox).not.toContainText(token)

    await dialog.getByRole('button', { name: 'Show full prompt' }).click()
    await expect(promptBox).toContainText(token)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(dialog.getByText('Waiting for your agent to connect…')).toBeVisible()

    // Simulate the agent's first call with the copied key.
    const proof = await page.request.get('/api/projects', {
        headers: { authorization: `Bearer ${token}`, 'user-agent': 'claude-code/2.0' },
    })
    expect(proof.status()).toBe(200)

    await expect(dialog.getByText('Connected: Claude Code')).toBeVisible({ timeout: 15_000 })
    await captureEvidenceScreenshot(dialog, testInfo, 'agent-connect-connected.png')

    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    // A completed connection hides the pill for good.
    await expect(page.getByRole('button', { name: 'Connect your agent', exact: true })).toHaveCount(
        0
    )
})
