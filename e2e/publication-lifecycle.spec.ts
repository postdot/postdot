import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'
import AxeBuilder from './support/accessibility'
import { captureEvidencePath } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

// A publication between review and its slot: an API-prepared draft waits for a person to
// approve it before anything is scheduled, and moving pending work keeps its schedule and
// history instead of starting over.

test('shows an API-prepared publication for human approval before it is scheduled', async ({
    page,
}) => {
    test.setTimeout(60_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })

    const suffix = randomUUID().slice(0, 8)
    const projectId = await createAccountAndProject(page, suffix)
    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: `Approval destination ${suffix}` },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }

    const keyResponse = await page.request.post('/api/api-keys', {
        data: {
            projectIds: [projectId],
            actionAccess: ['publication:manage'],
        },
    })
    expect(keyResponse.status()).toBe(201)
    const { token } = (await keyResponse.json()) as { token: string }

    const title = `Agent proposal ${suffix}`
    const proposedScheduledAt = Date.now() + 60 * 60 * 1_000
    const draftResponse = await page.request.post(`/api/projects/${projectId}/posts`, {
        headers: { authorization: `Bearer ${token}` },
        data: {
            title,
            sourceContent: {
                body: { text: `Prepared without dispatch ${suffix}`, format: 'plain_text' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(draftResponse.status()).toBe(201)
    const draftBody = (await draftResponse.json()) as {
        publications: Array<{ id: string; state: string }>
    }
    const publication = draftBody.publications[0]
    if (publication === undefined) throw new Error('The agent draft was not returned')
    expect(publication.state).toBe('draft')

    const requestResponse = await page.request.post(
        `/api/projects/${projectId}/publications/${publication.id}/approval-request`,
        {
            headers: { authorization: `Bearer ${token}` },
            data: { expectedDraftRevision: 1, proposedScheduledAt },
        }
    )
    expect(requestResponse.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const approvalSection = page.getByRole('region', { name: 'Awaiting approval' })
    await expect(approvalSection).toBeVisible()
    await expect(approvalSection.getByRole('link', { name: title, exact: true })).toBeVisible()
    await expect(approvalSection).toContainText('Proposed for')
    await expect(
        approvalSection.getByRole('button', { name: 'Approve & schedule', exact: true })
    ).toBeEnabled()

    for (const width of [1280, 820, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(approvalSection).toBeVisible()
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        expect(
            await page
                .locator('[data-dashboard-scroll]')
                .evaluate(element => element.scrollWidth <= element.clientWidth + 1)
        ).toBe(true)
    }
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    const translatedSection = page.getByRole('region', { name: fr.approval_requests_title })
    await expect(translatedSection).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    const approve = translatedSection.getByRole('button', {
        name: fr.approval_requests_approve,
        exact: true,
    })
    // Exercise presentation of a refused legacy request. Actual profile activation
    // supersedes pending requests, so this UI boundary uses the server error contract.
    const approvalUrl = `**/api/projects/${projectId}/publications/${publication.id}/approval-request/approve`
    await page.route(approvalUrl, route =>
        route.fulfill({
            status: 400,
            json: {
                error: {
                    code: 'invalid_content',
                    message:
                        'Publication target content is incompatible with the active channel profile fixture v2 while it satisfies fixture v1: Content too long',
                },
            },
        })
    )
    await approve.click()
    await expect(translatedSection.getByRole('alert')).toHaveText(
        fr.approval_requests_active_profile_mismatch
    )
    await expect(approve).toBeEnabled()
    const retainedResponse = await page.request.get(
        `/api/projects/${projectId}/publications/${publication.id}/editor`
    )
    expect(retainedResponse.status()).toBe(200)
    expect(await retainedResponse.json()).toMatchObject({
        editor: { publication: { state: 'draft', scheduledAt: null } },
    })
    await page.unroute(approvalUrl)
    await approve.focus()
    await page.keyboard.press('Enter')
    await expect(translatedSection).toHaveCount(0)

    const publicationsResponse = await page.request.get(
        `/api/projects/${projectId}/publications?state=scheduled`
    )
    expect(publicationsResponse.status()).toBe(200)
    expect(await publicationsResponse.json()).toMatchObject({
        publications: [
            {
                id: publication.id,
                state: 'scheduled',
                scheduledAt: proposedScheduledAt,
            },
        ],
    })
})

async function createAccountAndProject(page: Page, suffix: string) {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E approval project ${suffix}`,
    })
    return projectId
}

// Folded from publication-move.spec.ts.
for (const [locale, messages] of [
    ['en', en],
    ['fr', fr],
] as const) {
    test(`moves pending work explicitly while retaining its schedule and history in ${locale}`, async ({
        page,
    }) => {
        test.setTimeout(90000)
        const suffix = randomUUID().slice(0, 8)
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'Move operator',
                        email: `move-${suffix}@example.test`,
                        password: 'move-browser-password-123',
                    },
                })
            ).status()
        ).toBe(200)
        const workspaceResponse = await page.request.post('/api/workspaces', {
            data: { name: `Moves ${suffix}` },
        })
        const { workspace } = (await workspaceResponse.json()) as { workspace: { id: string } }
        const projectResponse = await page.request.post('/api/projects', {
            data: { name: `Moves ${suffix}`, workspaceId: workspace.id },
        })
        const { project } = (await projectResponse.json()) as { project: { id: string } }
        const createChannel = async (name: string) => {
            const response = await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name },
            })
            expect(response.status()).toBe(201)
            return ((await response.json()) as { channel: { id: string; name: string } }).channel
        }
        const source = await createChannel(`Source ${suffix}`)
        const target = await createChannel(`Target ${suffix}`)
        const scheduledAt = Date.now() + 86400000
        const created = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: `Announcement ${suffix}`,
                sourceContent: {
                    body: { format: 'plain_text', text: 'Retained announcement' },
                    media: [],
                },
                publications: [{ channelId: source.id, deliveryMode: 'manual', scheduledAt }],
            },
        })
        expect(created.status()).toBe(201)
        const { publications } = (await created.json()) as {
            publications: { id: string; postId: string }[]
        }
        const original = publications[0]!
        await page.addInitScript(value => localStorage.setItem('PARAGLIDE_LOCALE', value), locale)
        await page.goto(`/dashboard/projects/${project.id}/publications/${original.id}`)
        // UX-774: changing channel is in the channel's menu.
        await page.locator('[data-channel-active] [data-publication-row-actions]').click()
        await page
            .getByRole('menuitem', { name: messages.publication_move_action, exact: true })
            .click()
        const dialog = page.getByRole('dialog').filter({
            has: page.getByRole('heading', {
                name: messages.publication_move_title,
                exact: true,
            }),
        })
        await expect(
            dialog.getByRole('button', { name: messages.publication_move_confirm, exact: true })
        ).toBeDisabled()
        await dialog.getByRole('combobox', { name: messages.publication_move_channel }).click()
        await page.getByRole('option', { name: target.name, exact: true }).click()
        for (const width of [1280, 820, 390]) {
            await page.setViewportSize({ width, height: 900 })
            expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
            if (locale === 'en' && width !== 820)
                await captureEvidencePath(page, { path: `/tmp/postdot-move-${width}.png` })
        }
        const responsePromise = page.waitForResponse(
            response =>
                response.url().endsWith(`/publications/${original.id}/move`) &&
                response.request().method() === 'POST'
        )
        await dialog
            .getByRole('button', { name: messages.publication_move_confirm, exact: true })
            .click()
        const response = await responsePromise
        expect(response.status()).toBe(201)
        const { editor } = (await response.json()) as {
            editor: {
                publication: {
                    id: string
                    postId: string
                    channelId: string
                    scheduledAt: number
                    state: string
                }
                movement: { fromPublicationId: string }
                draft: { content: unknown }
            }
        }
        expect(editor.publication).toMatchObject({
            postId: original.postId,
            channelId: target.id,
            scheduledAt,
            state: 'scheduled',
        })
        expect(editor.movement.fromPublicationId).toBe(original.id)
        expect(editor.draft.content).toMatchObject({ body: 'Retained announcement' })
        await expect(page).toHaveURL(new RegExp(`/publications/${editor.publication.id}$`))
        await page
            .getByRole('link', { name: messages.publication_move_original, exact: true })
            .click()
        await expect(page).toHaveURL(new RegExp(`/publications/${original.id}$`))
        await expect(
            page.getByRole('link', { name: messages.publication_move_replacement, exact: true })
        ).toBeVisible()
        const previousResponse = await page.request.get(
            `/api/projects/${project.id}/publications/${original.id}/editor`
        )
        const previous = (await previousResponse.json()) as {
            editor: {
                publication: { state: string; scheduledAt: number }
                movement: { canMove: boolean; toPublicationId: string }
            }
        }
        expect(previous.editor.publication).toMatchObject({ state: 'cancelled', scheduledAt })
        expect(previous.editor.movement).toMatchObject({
            canMove: false,
            toPublicationId: editor.publication.id,
        })
    })
}
