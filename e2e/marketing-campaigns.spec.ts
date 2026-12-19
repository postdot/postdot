import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

test.use({ timezoneId: 'UTC' })

// Marketing tools stay hidden until a project editor opts in: the switch in
// project settings creates and edits campaigns, deletion asks first, and a
// queue campaign filter in the address falls away when its campaign is gone
// or the mode goes off, so the full list comes back.

interface Campaign {
    readonly color: string | null
    readonly id: string
    readonly name: string
}

async function listCampaigns(page: Page, projectId: string): Promise<Campaign[]> {
    const response = await page.request.get(`/api/projects/${projectId}/campaigns`)
    expect(response.status()).toBe(200)
    return ((await response.json()) as { campaigns: Campaign[] }).campaigns
}

async function setMarketing(page: Page, projectId: string, enabled: boolean) {
    const response = await page.request.patch(`/api/projects/${projectId}/marketing`, {
        data: { enabled },
    })
    expect(response.status()).toBe(200)
}

async function createCampaign(page: Page, projectId: string, name: string): Promise<Campaign> {
    const response = await page.request.post(`/api/projects/${projectId}/campaigns`, {
        data: { name },
    })
    expect(response.status()).toBe(201)
    return ((await response.json()) as { campaign: Campaign }).campaign
}

async function seedDraftPost(page: Page, projectId: string, suffix: string) {
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Newsroom ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    const title = `Queue post ${suffix}`
    const postResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            title,
            sourceContent: {
                body: { text: `Draft body ${suffix}`, format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt: null }],
        },
    })
    expect(postResponse.status()).toBe(201)
    const { post } = (await postResponse.json()) as { post: { id: string } }
    return { postId: post.id, title }
}

async function assignPostToCampaign(
    page: Page,
    projectId: string,
    postId: string,
    campaignId: string
) {
    const response = await page.request.patch(
        `/api/projects/${projectId}/posts/${postId}/marketing`,
        { data: { campaignId, utmOptOut: false } }
    )
    expect(response.status()).toBe(200)
}

async function seedQueueProject(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E marketing queue ${suffix}`,
    })
    await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), 'en')
    const { postId, title } = await seedDraftPost(page, projectId, suffix)
    const assigned = await (async () => {
        await setMarketing(page, projectId, true)
        const campaign = await createCampaign(page, projectId, `Assigned ${suffix}`)
        await assignPostToCampaign(page, projectId, postId, campaign.id)
        return campaign
    })()
    return { assigned, projectId, title }
}

async function expectQueueSettled(page: Page, title: string) {
    await expect(page.getByRole('tab', { name: new RegExp(en.queue_all) })).toBeVisible()
    // Settled means the rows rendered, or the empty state did: a filtered
    // list with nothing in it replaces the toolbar instead of sitting under it.
    await expect
        .poll(
            async () =>
                (await page.getByText(title, { exact: true }).count()) +
                (await page.getByText(en.queue_no_publications, { exact: true }).count())
        )
        .toBeGreaterThan(0)
}

async function expectCampaignParam(page: Page, campaignId: string | null) {
    await expect.poll(() => new URL(page.url()).searchParams.get('campaignId')).toBe(campaignId)
}

test('opts into marketing tools, creates and edits a campaign, and cancels then confirms deletion', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E marketing ${suffix}`,
    })
    await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), 'en')

    // The mode starts off: the switch is the only marketing control, and the
    // campaign surface answers not found.
    const mode = await page.request.get(`/api/projects/${projectId}/marketing`)
    expect(mode.status()).toBe(200)
    expect(await mode.json()).toEqual({ marketing: { enabled: false } })
    expect((await page.request.get(`/api/projects/${projectId}/campaigns`)).status()).toBe(404)

    await page.goto(`/dashboard/projects/${projectId}/settings`)
    const section = page.getByRole('region', { name: en.marketing_tools_title, exact: true })
    await expect(section).toBeVisible()
    const optIn = section.getByRole('switch', {
        name: en.marketing_tools_enable_label,
        exact: true,
    })
    await expect(optIn).not.toBeChecked()
    await expect(
        section.getByRole('button', { name: en.campaign_add_button, exact: true })
    ).toHaveCount(0)

    // Opting in reveals the campaign list and its create form.
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().includes(`/api/projects/${projectId}/marketing`) &&
                response.request().method() === 'PATCH' &&
                response.ok()
        ),
        optIn.click(),
    ])
    await expect(optIn).toBeChecked()
    await expect(section.getByText(en.campaigns_empty, { exact: true })).toBeVisible()

    // Create a campaign from the form; the API holds the same row.
    const launchName = `Launch ${suffix}`
    await section.getByLabel(en.campaign_name_label, { exact: true }).fill(launchName)
    await section.getByRole('button', { name: en.campaign_color_blue_label, exact: true }).click()
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().includes(`/api/projects/${projectId}/campaigns`) &&
                response.request().method() === 'POST' &&
                response.ok()
        ),
        section.getByRole('button', { name: en.campaign_add_button, exact: true }).click(),
    ])
    await expect(section.getByText(launchName, { exact: true })).toBeVisible()
    await expect
        .poll(async () =>
            (await listCampaigns(page, projectId)).map(campaign => ({
                color: campaign.color,
                name: campaign.name,
            }))
        )
        .toEqual([{ color: '#3b82f6', name: launchName }])

    const campaignRow = (name: string) => section.locator('li').filter({ hasText: name })

    // Edit renames the campaign in the list and through the API.
    const seasonName = `Season ${suffix}`
    await campaignRow(launchName).getByRole('button', { name: en.common_edit, exact: true }).click()
    await campaignRow(launchName)
        .getByLabel(en.campaign_name_label, { exact: true })
        .fill(seasonName)
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().includes(`/api/projects/${projectId}/campaigns/`) &&
                response.request().method() === 'PATCH' &&
                response.ok()
        ),
        campaignRow(launchName).getByRole('button', { name: en.common_save, exact: true }).click(),
    ])
    await expect(section.getByText(seasonName, { exact: true })).toBeVisible()
    await expect(section.getByText(launchName, { exact: true })).toHaveCount(0)
    await expect.poll(async () => (await listCampaigns(page, projectId))[0]?.name).toBe(seasonName)

    // Cancelling the delete confirmation keeps the campaign everywhere.
    await campaignRow(seasonName)
        .getByRole('button', { name: en.campaign_delete_button, exact: true })
        .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(
        dialog.getByRole('heading', { name: en.campaign_delete_title, exact: true })
    ).toBeVisible()
    await expect(dialog.getByText(seasonName, { exact: true })).toBeVisible()
    await expect(dialog.getByText(en.campaign_delete_note, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: en.common_cancel, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(section.getByText(seasonName, { exact: true })).toBeVisible()
    await expect
        .poll(async () => (await listCampaigns(page, projectId)).map(campaign => campaign.name))
        .toEqual([seasonName])

    // Confirming the deletion removes it from the list and the API.
    await campaignRow(seasonName)
        .getByRole('button', { name: en.campaign_delete_button, exact: true })
        .click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().includes(`/api/projects/${projectId}/campaigns/`) &&
                response.request().method() === 'DELETE' &&
                response.ok()
        ),
        page
            .getByRole('dialog')
            .getByRole('button', { name: en.campaign_delete_button, exact: true })
            .click(),
    ])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(section.getByText(seasonName, { exact: true })).toHaveCount(0)
    await expect(section.getByText(en.campaigns_empty, { exact: true })).toBeVisible()
    await expect.poll(async () => listCampaigns(page, projectId)).toEqual([])
})

test('restores the queue list when the campaign filter names a deleted campaign', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const { assigned, projectId, title } = await seedQueueProject(page, suffix)
    const other = await createCampaign(page, projectId, `Other ${suffix}`)

    // A live campaign filter applies: the post sits in another campaign, so
    // the filtered list holds nothing and the address keeps the filter.
    await page.goto(`/dashboard/projects/${projectId}/queue?campaignId=${other.id}`)
    await expectQueueSettled(page, title)
    await expectCampaignParam(page, other.id)
    await expect(page.getByText(title, { exact: true })).toHaveCount(0)

    const deleted = await page.request.delete(`/api/projects/${projectId}/campaigns/${other.id}`)
    expect(deleted.status()).toBe(200)

    // The same address now names nothing: Studio drops the filter and the
    // unfiltered list, this post included, comes back.
    await page.reload()
    await expectCampaignParam(page, null)
    await expectQueueSettled(page, title)
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await expect
        .poll(async () => (await listCampaigns(page, projectId)).map(campaign => campaign.id))
        .toEqual([assigned.id])
})

test('restores the queue list when marketing tools are off behind a campaign filter', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    const { assigned, projectId, title } = await seedQueueProject(page, suffix)

    // While the mode is on, its campaign filter keeps the address and the
    // assigned post shows under it.
    await page.goto(`/dashboard/projects/${projectId}/queue?campaignId=${assigned.id}`)
    await expectQueueSettled(page, title)
    await expectCampaignParam(page, assigned.id)
    await expect(page.getByText(title, { exact: true })).toBeVisible()

    await setMarketing(page, projectId, false)
    expect((await page.request.get(`/api/projects/${projectId}/campaigns`)).status()).toBe(404)

    // The bookmarked address still carries the filter, but with the mode off
    // Studio drops it and lists everything again.
    await page.goto(`/dashboard/projects/${projectId}/queue?campaignId=${assigned.id}`)
    await expectCampaignParam(page, null)
    await expectQueueSettled(page, title)
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await expect(page.getByText(assigned.name, { exact: true })).toHaveCount(0)
})
