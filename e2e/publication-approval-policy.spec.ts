import { randomUUID } from 'node:crypto'

import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'

import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'
import AxeBuilder from './support/accessibility'
import { createAuthenticatedProject, signUpAndAcceptInvitation } from './support/session'

// One project-wide approval pool, and nobody decides their own request. The owner
// says in People who may approve and whether a member's publications need
// approval, so this scenario needs two people rather than two API keys of one:
// the author keeps waiting and the approver decides.

test('keeps an author waiting and lets another member approve', async ({ browser, page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })

    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Approval policy ${suffix}`,
    })
    // Invited, they are a plain member of the workspace: who runs it waits for nobody.
    const reviewer = await joinInNewContext(
        browser,
        page,
        projectId,
        `approval-reviewer-${suffix}@postdot.local`
    )
    try {
        const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: `Approval destination ${suffix}` },
        })
        expect(channelResponse.status()).toBe(201)
        const { channel } = (await channelResponse.json()) as { channel: { id: string } }
        const grantResponse = await page.request.post(`/api/projects/${projectId}/user-grants`, {
            data: { userId: reviewer.userId, role: 'editor' },
        })
        expect(grantResponse.status()).toBe(201)

        // The member's work waits for a decision because they asked for one.
        const title = `Review draft ${suffix}`
        const proposedScheduledAt = Date.now() + 60 * 60 * 1_000
        const draftResponse = await reviewer.context.request.post(
            `/api/projects/${projectId}/posts`,
            {
                data: {
                    title,
                    sourceContent: {
                        body: { text: `Please review ${suffix}`, format: 'plain_text' },
                        media: [],
                    },
                    publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
                },
            }
        )
        expect(draftResponse.status()).toBe(201)
        const publicationId = (
            (await draftResponse.json()) as { publications: Array<{ id: string }> }
        ).publications[0]!.id
        const requestResponse = await reviewer.context.request.post(
            `/api/projects/${projectId}/publications/${publicationId}/approval-request`,
            { data: { expectedDraftRevision: 1, proposedScheduledAt } }
        )
        expect(requestResponse.status()).toBe(201)

        // The owner sets the member's approval policy from People: one compact
        // control per row, no new page (ADR-103 §4 and §5).
        await page.goto(`/dashboard/projects/${projectId}/access`)
        const members = page.getByRole('list', { name: 'Members' })
        const reviewerRow = members.getByRole('listitem').filter({ hasText: reviewer.email })
        const policy = reviewerRow.getByRole('button', {
            name: `Approval policy for ${reviewer.name}`,
        })
        await expect(policy).toContainText('Can approve')
        await policy.click()
        await page.getByRole('menuitemcheckbox', { name: 'Needs approval' }).click()
        await expect(policy).toContainText('Needs approval')
        await expect(policy).toContainText('Can approve')
        await page.keyboard.press('Escape')
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        for (const width of [1440, 820, 390]) {
            await page.setViewportSize({ width, height: 900 })
            await expect(policy).toBeVisible()
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        }

        // The author sees the request waiting, with no decision of their own.
        await reviewer.page.goto(`/dashboard/projects/${projectId}/queue`)
        const authorSection = reviewer.page.getByRole('region', { name: 'Awaiting approval' })
        await expect(authorSection).toBeVisible()
        await expect(authorSection).toContainText('Waiting for someone else to decide.')
        await expect(
            authorSection.getByRole('button', { name: 'Approve & schedule', exact: true })
        ).toHaveCount(0)
        expect((await new AxeBuilder({ page: reviewer.page }).analyze()).violations).toEqual([])

        // The approver sees the decision, in both languages.
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/dashboard/projects/${projectId}/queue`)
        const approverSection = page.getByRole('region', { name: 'Awaiting approval' })
        const approve = approverSection.getByRole('button', {
            name: 'Approve & schedule',
            exact: true,
        })
        await expect(approve).toBeEnabled()
        await openLanguageMenu(page)
        await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
        await expect(page.getByRole('menu')).toHaveCount(0)
        const translatedSection = page.getByRole('region', { name: fr.approval_requests_title })
        await expect(
            translatedSection.getByRole('button', {
                name: fr.approval_requests_approve,
                exact: true,
            })
        ).toBeEnabled()

        // A refused decision keeps the request and its draft, and says why.
        const approvalUrl = `**/api/projects/${projectId}/publications/${publicationId}/approval-request/approve`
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
        const translatedApprove = translatedSection.getByRole('button', {
            name: fr.approval_requests_approve,
            exact: true,
        })
        await translatedApprove.click()
        await expect(translatedSection.getByRole('alert')).toHaveText(
            fr.approval_requests_active_profile_mismatch
        )
        await page.unroute(approvalUrl)
        await translatedApprove.click()
        await expect(translatedSection).toHaveCount(0)
        const scheduledResponse = await page.request.get(
            `/api/projects/${projectId}/publications?state=scheduled`
        )
        expect(await scheduledResponse.json()).toMatchObject({
            publications: [
                { id: publicationId, state: 'scheduled', scheduledAt: proposedScheduledAt },
            ],
        })

        // With one approver left, the owner's own request stays pending and names
        // the way out instead of approving itself. The language switch above
        // persists, so return to English before reading the member row.
        await openLanguageMenu(page)
        await page.getByRole('menuitem', { name: 'English', exact: true }).click()
        await expect(page.getByRole('menu')).toHaveCount(0)
        await page.goto(`/dashboard/projects/${projectId}/access`)
        const policyAgain = page
            .getByRole('list', { name: 'Members' })
            .getByRole('listitem')
            .filter({ hasText: reviewer.email })
            .getByRole('button', { name: `Approval policy for ${reviewer.name}` })
        await policyAgain.click()
        await page.getByRole('menuitemcheckbox', { name: 'Can approve' }).click()
        await expect(policyAgain).toHaveAttribute(
            'aria-label',
            `Approval policy for ${reviewer.name}: Needs approval`
        )
        await page.keyboard.press('Escape')
        const ownDraft = await page.request.post(`/api/projects/${projectId}/posts`, {
            data: {
                title: `Owner draft ${suffix}`,
                sourceContent: {
                    body: { text: `Owner review ${suffix}`, format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(ownDraft.status()).toBe(201)
        const ownerPublicationId = (
            (await ownDraft.json()) as { publications: Array<{ id: string }> }
        ).publications[0]!.id
        expect(
            (
                await page.request.post(
                    `/api/projects/${projectId}/publications/${ownerPublicationId}/approval-request`,
                    { data: { expectedDraftRevision: 1, proposedScheduledAt } }
                )
            ).status()
        ).toBe(201)
        await page.goto(`/dashboard/projects/${projectId}/queue`)
        const soleApproverSection = page.getByRole('region', { name: 'Awaiting approval' })
        await expect(soleApproverSection).toContainText('Waiting for someone else to decide.')
        await expect(soleApproverSection).toContainText(
            'Nobody else can approve yet, so someone else with approval rights must review this.'
        )
        await expect(
            soleApproverSection.getByRole('link', { name: 'Open People', exact: true })
        ).toHaveAttribute('href', `/dashboard/projects/${projectId}/access`)
        await expect(
            soleApproverSection.getByRole('button', { name: 'Approve & schedule', exact: true })
        ).toHaveCount(0)
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    } finally {
        await reviewer.context.close()
    }
})

/** A second person with their own session, as a real second member has. */
async function joinInNewContext(
    browser: Browser,
    owner: Page,
    projectId: string,
    email: string
): Promise<{ context: BrowserContext; page: Page; userId: string; name: string; email: string }> {
    const invited = await owner.request.post(`/api/projects/${projectId}/invitations`, {
        data: { email, role: 'editor' },
    })
    const { invitation } = (await invited.json()) as { invitation: { id: string } }
    const context = await browser.newContext()
    const page = await context.newPage()
    const name = email.split('@', 1)[0]!
    const { userId } = await signUpAndAcceptInvitation(page, invitation.id, {
        email,
        name,
        password: 'approval-policy-browser-password',
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    return { context, page, userId, name, email }
}
