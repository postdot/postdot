import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { signUpFreshAccount } from './support/session'

// A client assigned in project settings groups the project in the header
// switcher, and typing the client name there filters to its projects.

test('assigns a client in project settings and filters the switcher by it', async ({ page }) => {
    test.setTimeout(60_000)
    await signUpFreshAccount(page, { name: 'Client owner' })

    const workspaces = await page.request.get('/api/workspaces')
    expect(workspaces.status()).toBe(200)
    const workspaceId = ((await workspaces.json()) as { workspaces: { id: string }[] })
        .workspaces[0]?.id
    if (workspaceId === undefined) throw new Error('Expected a default workspace')

    const clientResponse = await page.request.post(`/api/workspaces/${workspaceId}/clients`, {
        data: { name: 'North Pier' },
    })
    expect(clientResponse.status()).toBe(201)

    const projectResponse = await page.request.post('/api/projects', {
        data: { name: 'Harbor Journal' },
    })
    expect(projectResponse.status()).toBe(201)
    const project = ((await projectResponse.json()) as { project: { id: string } }).project

    await page.goto(`/dashboard/projects/${project.id}/settings`)
    const clientSelect = page.getByRole('combobox', { name: en.nav_client, exact: true })
    await expect(clientSelect).toBeVisible()
    await clientSelect.click()
    await page.getByRole('option', { name: 'North Pier', exact: true }).click()
    await expect(clientSelect).toContainText('North Pier')

    // The grouped switcher names the client, and typing its name keeps its project.
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    await page.getByRole('combobox', { name: en.nav_select_project, exact: true }).click()
    await expect(page.getByText('North Pier', { exact: true })).toBeVisible()
    await page.getByLabel(en.nav_search_project, { exact: true }).fill('North Pier')
    await expect(
        page.getByRole('option', { name: /Harbor Journal/ }).first()
    ).toBeVisible()
})
