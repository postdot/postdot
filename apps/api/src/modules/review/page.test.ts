import { describe, expect, it } from 'bun:test'

import { formatReviewDate, reviewPageNumberingSystem, reviewPageText } from './copy'
import { renderReviewPage, type ReviewPageModel } from './page'

/**
 * The public page is the product's face for a client who has no account, so the
 * things that make it look like Postdot rather than a bare form are guarded here:
 * its own faces, the digits its reader writes, and a decision area that hides the
 * comment box until somebody asks for changes.
 */

const instant = Date.UTC(2026, 11, 18, 4, 26)

function readyModel(overrides: Partial<ReviewPageModel> = {}): ReviewPageModel {
    return {
        locale: 'en',
        text: reviewPageText.en,
        state: 'ready',
        projectName: 'Field Notes Editorial',
        reviewerName: 'Camille Roux',
        postTitle: 'Draft: year in review',
        destination: {
            channelName: 'Field Notes on Mastodon',
            platformName: 'Mastodon',
            headline: null,
            body: 'A look back at a year of field reports.',
            media: [],
        },
        scheduledLabel: 'Scheduled for 18 December 2026 at 04:26',
        expiresLabel: 'This link stops working on 25 December 2026.',
        decision: null,
        comment: null,
        commentMissing: false,
        decisionFailed: false,
        actionPath: '/review/token',
        comments: [],
        commentsWritable: true,
        commentFailed: false,
        ...overrides,
    }
}

describe('review page dates', () => {
    it('writes dates in the digits each language uses', () => {
        expect(formatReviewDate(instant, 'ar', 'UTC', false)).toMatch(/[٠-٩]/u)
        expect(formatReviewDate(instant, 'fa', 'UTC', false)).toMatch(/[۰-۹]/u)
        expect(formatReviewDate(instant, 'ur', 'UTC', false)).toMatch(/\d/u)
        expect(formatReviewDate(instant, 'en', 'UTC', false)).toBe('December 18, 2026')
    })

    it('names a numbering system per locale instead of trusting the server', () => {
        expect(reviewPageNumberingSystem('ar')).toBe('arab')
        expect(reviewPageNumberingSystem('fa')).toBe('arabext')
        for (const locale of ['ur', 'en', 'fr', 'hi'] as const)
            expect(reviewPageNumberingSystem(locale)).toBe('latn')
    })
})

describe('review page markup', () => {
    it('declares the Studio faces with their unicode ranges', () => {
        const html = renderReviewPage(readyModel())
        expect(html).toContain("font-family: 'Host Grotesk'")
        expect(html).toContain("font-family: 'Noto Sans Arabic'")
        expect(html).toContain("font-family: 'Vazirmatn'")
        expect(html).toContain('unicode-range: U+0600-06FF')
        expect(html).toContain("url('/review/fonts/host-grotesk.woff2')")
        expect(html).not.toContain('system-ui, -apple-system')
    })

    it('appends the script face for the locales that need it', () => {
        const arabic = renderReviewPage(readyModel({ locale: 'ar', text: reviewPageText.ar }))
        expect(arabic).toContain("'Host Grotesk', 'Noto Sans Arabic'")
        expect(arabic).toContain('dir="rtl"')
        const persian = renderReviewPage(readyModel({ locale: 'fa', text: reviewPageText.fa }))
        expect(persian).toContain("'Host Grotesk', 'Vazirmatn'")
    })

    it('keeps a reviewer name inside the sentence that greets them', () => {
        const arabic = renderReviewPage(readyModel({ locale: 'ar', text: reviewPageText.ar }))
        expect(arabic).toContain('<p class="lede"><bdi>Camille Roux</bdi>')
        expect(arabic).not.toContain('<p class="lede" dir=')
    })

    it('keeps the comment box shut until somebody asks for changes', () => {
        const page = renderReviewPage(readyModel())
        expect(page).toContain('<section class="panel" id="request-changes">')
        expect(page).toContain('href="#request-changes"')
        expect(page).toContain('value="approved"')
        expect(page).toContain('value="changes_requested"')

        // A post that failed to record a decision keeps the box open.
        const reopened = renderReviewPage(
            readyModel({ commentMissing: true, decisionFailed: false })
        )
        expect(reopened).toContain('<section class="panel open" id="request-changes">')
    })

    it('leads nowhere but its own form', () => {
        const page = renderReviewPage(readyModel())
        for (const match of page.matchAll(/href="([^"]*)"/gu)) {
            expect(match[1]).toMatch(/^#/u)
        }
        for (const match of page.matchAll(/src="([^"]*)"/gu)) {
            expect(match[1]).not.toMatch(/^https?:/u)
        }
    })

    it('gives the post card the shape and direction of a destination', () => {
        const page = renderReviewPage(readyModel())
        expect(page).toContain('class="author"')
        expect(page).toContain('class="post-title" dir="auto"')
        expect(page).toContain('class="post-body" dir="auto"')
        expect(page).toContain('Field Notes on Mastodon')
        expect(page).toContain('Mastodon')
    })

    it('shows the decision and its comment once the review is done', () => {
        const page = renderReviewPage(
            readyModel({
                state: 'decided',
                decision: 'changes_requested',
                comment: 'Please name the contractor.',
            })
        )
        expect(page).toContain(reviewPageText.en.changesTitle)
        expect(page).toContain('Please name the contractor.')
        expect(page).not.toContain('value="approved"')
    })
})
