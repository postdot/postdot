import { expect, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin } from './support/session'

// The Performance screen: one page that answers "did we show up" with the strip, and
// "what happened" with the charts each of which offers its own data table. The dates are read
// in the project's zone, so the viewer stays UTC and the day the numbers land on is the
// project's day rather than the machine's.
test.use({ timezoneId: 'UTC' })

async function setup(page: Page) {
    await page.addInitScript(() => {
        localStorage.setItem('PARAGLIDE_LOCALE', 'en')
        localStorage.setItem('postdot-theme', 'light')
    })
    await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: {
            name: `Glance analytics ${crypto.randomUUID().slice(0, 8)}`,
            timeZone: 'Europe/Paris',
        },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string; name: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Glance desk' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    // The workspace is the one holding the created project: the first workspace
    // on the account need not hold it.
    const listed = await page.request.get('/api/projects')
    expect(listed.status()).toBe(200)
    const found = (
        (await listed.json()) as {
            projects: { id: string; workspaceId?: string | null }[]
        }
    ).projects.find(entry => entry.id === project.id)
    const workspaceId = found?.workspaceId
    if (workspaceId === undefined || workspaceId === null) {
        throw new Error('The created project has no workspace')
    }
    return { project, channel, workspaceId }
}

/** One real publication, through the same promote and publish endpoints Studio calls. */
async function publishManually(page: Page, projectId: string, channelId: string) {
    const base = `/api/projects/${projectId}`
    const made = await page.request.post(`${base}/posts`, {
        data: {
            title: 'The gauge at first light',
            sourceContent: {
                body: {
                    text: 'Readings from the tide gauge, taken before the wind got up.',
                    format: 'plain_text',
                },
                media: [],
            },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(made.status()).toBe(201)
    const publicationId = ((await made.json()) as { publications: { id: string }[] })
        .publications[0]!.id
    const path = `${base}/publications/${publicationId}`
    const editor = (await (await page.request.get(`${path}/editor`)).json()) as {
        editor: { draft: { revision: number } }
    }
    expect(
        (
            await page.request.post(`${path}/draft/promote`, {
                data: {
                    expectedRevision: editor.editor.draft.revision,
                    scheduledAt: Date.now() + 1000,
                },
            })
        ).status()
    ).toBe(200)
    await expect
        .poll(async () =>
            (
                (await (await page.request.get(`${base}/publications/due`)).json()) as {
                    publications: { id: string }[]
                }
            ).publications.some(publication => publication.id === publicationId)
        )
        .toBe(true)
    expect(
        (
            await page.request.post(`${path}/publish`, {
                data: { externalUrl: 'https://example.com/glance' },
            })
        ).status()
    ).toBe(200)
}

test('reads the period at a glance, opens a chart as a table, and says what nobody measured', async ({
    page,
}) => {
    const { project, channel } = await setup(page)
    await publishManually(page, project.id, channel.id)
    await page.setViewportSize({ width: 1440, height: 1000 })

    await page.goto(`/dashboard/projects/${project.id}/performance`)

    // The strip answers before the charts, one numeral per cell and no boxed card.
    const published = page.locator('[data-kpi="published"]')
    await expect(published).toContainText(en.delivery_published)
    await expect(published.locator('dd').first()).toHaveText('1')
    // Nothing has collected engagement for that publication: the strip leaves those figures
    // out rather than drawing a zero, and the engagement panel says what is missing.
    await expect(page.locator('[data-kpi="interactions"]')).toHaveCount(0)
    await expect(page.locator('[data-kpi="reach"]')).toHaveCount(0)
    await expect(page.getByText(en.performance_not_collected).first()).toBeVisible()

    // Every chart offers its own table, closed until asked for.
    const tableToggle = page.getByRole('button', { name: en.performance_show_table, exact: true })
    const firstToggle = tableToggle.first()
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'false')
    await firstToggle.click()
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('table').first()).toBeVisible()

    // The period is in the URL, so a reload reads the same window.
    await page.getByRole('button', { name: 'Last 30 days', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Last 7 days', exact: true }).click()
    await expect(page).toHaveURL(/days=7/)
    await page.reload()
    await expect(page.locator('[data-kpi="published"]').locator('dd').first()).toHaveText('1')

    // The detailed report keeps the long table the summary leaves out.
    await page.getByRole('link', { name: en.performance_full_report, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/report`))
})

test('draws the workspace glance across projects and keeps the mirrored time axis on request', async ({
    page,
}) => {
    const { project, channel, workspaceId } = await setup(page)
    await publishManually(page, project.id, channel.id)
    await page.setViewportSize({ width: 1440, height: 1000 })

    // The page shows the counts the rollup endpoint reports for the period.
    const rollup = await page.request.get(`/api/workspaces/${workspaceId}/analytics?days=30`)
    expect(rollup.status()).toBe(200)
    const totals = (await rollup.json()) as {
        totals: { published: number }
        projects: { projectId: string; published: number }[]
    }
    expect(totals.totals.published).toBeGreaterThan(0)
    const publishingProjects = totals.projects.filter(entry => entry.published > 0).length

    await page.goto(`/dashboard/workspace/performance?workspaceId=${workspaceId}`)
    await expect(page.getByRole('heading', { name: en.nav_performance }).first()).toBeVisible()
    // The dashboard shell is around the page: its Performance destination renders.
    await expect(
        page.getByRole('link', { name: en.nav_performance, exact: true }).first()
    ).toBeVisible()
    await expect(page.locator('[data-kpi="published"]')).toContainText(
        en.performance_workspace_projects
    )
    await expect(page.locator('[data-kpi="published"]').locator('dd').first()).toHaveText(
        String(publishingProjects)
    )
    await expect(page.locator('[data-kpi="interactions"]').locator('dd').first()).toHaveText(
        String(totals.totals.published)
    )
    await expect(page.getByRole('table').first()).toContainText(project.name)

    // The row for this project carries its real published count.
    const row = page
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: project.name, exact: true }) })
    await expect(row).toBeVisible()
    await expect(row.locator('td').nth(1)).toHaveText('1')

    // The row drills into the project's own Performance page, same period.
    await page.getByRole('link', { name: project.name, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/performance`))
    await expect(page.locator('[data-kpi="published"]').locator('dd').first()).toHaveText('1')

    // The two Arabic axes are one URL apart, so the owner can compare them side by side.
    await page.goto(`/dashboard/projects/${project.id}/performance?timeAxis=mirror`)
    await expect(page).toHaveURL(/timeAxis=mirror/)
    await expect(page.locator('[data-kpi="published"]')).toContainText(en.delivery_published)

    // The mirrored axis is a reading aid, not a second page: nothing behind it changes.
    await page.goto(`/dashboard/projects/${project.id}/performance`)
    await expect(page).not.toHaveURL(/timeAxis=mirror/)
    await expect(page.locator('[data-kpi="published"]')).toContainText(en.delivery_published)
})

test('reports a failed workspace read as an error inside the shell, not as an empty workspace', async ({
    page,
}) => {
    const { project, channel, workspaceId } = await setup(page)
    await publishManually(page, project.id, channel.id)
    await page.setViewportSize({ width: 1440, height: 1000 })

    await page.route(
        url => url.pathname === `/api/workspaces/${workspaceId}/analytics`,
        route =>
            route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: { code: 'internal_error', message: 'Analytics unavailable' },
                }),
            })
    )
    await page.goto(`/dashboard/workspace/performance?workspaceId=${workspaceId}`)

    await expect(page.getByRole('button', { name: en.common_retry, exact: true })).toBeVisible()
    await expect(page.getByText(en.performance_workspace_empty, { exact: true })).toBeHidden()
    await expect(
        page.getByRole('link', { name: en.nav_performance, exact: true }).first()
    ).toBeVisible()
})

test('keeps the loaded workspace rows when a project series read fails', async ({ page }) => {
    const { project, channel, workspaceId } = await setup(page)
    await publishManually(page, project.id, channel.id)
    await page.setViewportSize({ width: 1440, height: 1000 })

    await page.route(
        url => url.pathname === `/api/projects/${project.id}/analytics`,
        route =>
            route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: { code: 'internal_error', message: 'Series unavailable' },
                }),
            })
    )
    await page.goto(`/dashboard/workspace/performance?workspaceId=${workspaceId}`)

    // The rollup loaded, so its counts and rows stay; only the trend reports the failure.
    await expect(page.getByRole('button', { name: en.common_retry, exact: true })).toBeVisible()
    const row = page
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: project.name, exact: true }) })
    await expect(row).toBeVisible()
    await expect(row.locator('td').nth(1)).toHaveText('1')
})
