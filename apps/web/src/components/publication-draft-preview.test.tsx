import { describe, expect, test } from 'bun:test'

import { instagramChannelProfile, instagramCarouselChannelProfile } from '@postdot/instagram'
import { linkedinChannelProfile } from '@postdot/linkedin'
import { xChannelProfile, xGalleryChannelProfile } from '@postdot/x'
import { renderToStaticMarkup } from 'react-dom/server'

import { PublicationDraftPreview } from '@/components/publication-draft-preview'
import type { Channel, ChannelListItem } from '@/lib/api'
import { LanguageProvider } from '@/lib/i18n'

const channel = {
    id: 'relay-channel',
    name: 'Relay',
    profileId: 'relay',
} as unknown as Channel

function renderPreview(
    execution: ChannelListItem['execution'],
    target?: Readonly<Record<string, unknown>>
) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <PublicationDraftPreview
                channel={channel}
                execution={execution}
                media={[]}
                postContent="Hello from the channel"
                postTitle=""
                target={target}
            />
        </LanguageProvider>
    )
}

/** Every platform action-row region in the markup: opening tag plus inner HTML. */
function actionRegions(html: string): string[] {
    const regions: string[] = []
    let from = 0
    for (;;) {
        const marker = html.indexOf('data-publication-preview-social-actions', from)
        if (marker === -1) return regions
        const openStart = html.lastIndexOf('<div', marker)
        const openEnd = html.indexOf('>', marker)
        const close = html.indexOf('</div>', openEnd)
        regions.push(html.slice(openStart, close))
        from = close + '</div>'.length
    }
}

function visibleText(html: string): string {
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;|&#160;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

// ADR-103 §8: a preview keeps the platform reply, repost and like rows for
// fidelity, drawn in neutral grey and never interactive, and they never carry
// invented engagement counts.
const platformsWithActionRows = [
    'x',
    'bluesky',
    'mastodon',
    'facebook',
    'instagram',
    'linkedin',
    'youtube',
]
const platformsWithoutActionRows = ['devto', 'discord', 'telegram']

describe('publication preview action rows', () => {
    for (const contractId of platformsWithActionRows) {
        test(`${contractId} draws its action row in neutral grey with no engagement numbers`, () => {
            const html = renderPreview({ kind: 'built_in', contractId })
            const regions = actionRegions(html)
            expect(regions.length).toBeGreaterThan(0)
            for (const region of regions) {
                const openingTag = region.slice(0, region.indexOf('>') + 1)
                expect(openingTag).toContain('aria-hidden="true"')
                expect(openingTag).toContain('pointer-events-none')
                expect(openingTag).toContain('text-muted-foreground')
                expect(/(^|\s)text-foreground(\s|")/.test(openingTag)).toBe(false)
                expect(openingTag).not.toContain('text-[#')
                expect(region).not.toContain('<button')
                expect(region).not.toContain('<a ')
                expect(visibleText(region)).not.toMatch(/\d/)
            }
        })
    }

    for (const contractId of platformsWithoutActionRows) {
        test(`${contractId} draws no action row`, () => {
            const html = renderPreview({ kind: 'built_in', contractId })
            expect(actionRegions(html)).toHaveLength(0)
        })
    }

    test('a manual channel draws no action row', () => {
        const html = renderPreview({ kind: 'manual' })
        expect(actionRegions(html)).toHaveLength(0)
    })

    test('thread replies repeat the same neutral, inert action row', () => {
        const html = renderPreview(
            {
                kind: 'built_in',
                contractId: 'x',
                revision: 'post-v3',
            } as unknown as ChannelListItem['execution'],
            { thread: [{ text: 'Second message' }] }
        )
        const regions = actionRegions(html)
        expect(regions.length).toBe(2)
        for (const region of regions) {
            expect(region.slice(0, region.indexOf('>') + 1)).toContain('pointer-events-none')
            expect(visibleText(region)).not.toMatch(/\d/)
        }
    })

    test('the whole preview text carries no invented numbers', () => {
        for (const contractId of [...platformsWithActionRows, ...platformsWithoutActionRows]) {
            const html = renderPreview({ kind: 'built_in', contractId })
            expect(visibleText(html), contractId).not.toMatch(/\d/)
        }
    })
})

function renderFidelity(input: {
    contractId: string
    profile: unknown
    text: string
    media?: readonly Record<string, unknown>[]
}) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <PublicationDraftPreview
                channel={channel}
                execution={{ kind: 'built_in', contractId: input.contractId }}
                profile={input.profile}
                media={[]}
                postContent={input.text}
                postTitle=""
                targetContent={input.text}
                target={{ media: input.media ?? [] }}
            />
        </LanguageProvider>
    )
}

// ADR-103 §8: the preview cuts text where the platform does and says, once, what will
// not publish. Both readings come from the channel's profile, which is what the publish
// validation compiles, so the preview cannot disagree with publishing.
describe('preview fidelity', () => {
    test('X cuts a long post at its weighted limit and names the rest', () => {
        const text = '日'.repeat(150)
        const html = renderFidelity({ contractId: 'x', profile: xChannelProfile, text })

        expect(html).toContain('data-preview-left-out="true"')
        expect(visibleText(html)).toContain('What will not publish:')
        // 150 CJK characters weigh 300, so 20 weighted characters stay behind.
        expect(visibleText(html)).toContain('20 characters past the 280-character limit')
        // 140 CJK characters fill X's 280 weighted characters; the rest is hidden.
        expect(visibleText(html)).toContain('日'.repeat(140))
        expect(visibleText(html)).not.toContain('日'.repeat(141))
    })

    test('X shows a post inside its limit in full and stays quiet', () => {
        const html = renderFidelity({
            contractId: 'x',
            profile: xChannelProfile,
            text: 'Short post',
        })
        expect(html).not.toContain('data-preview-left-out')
        expect(visibleText(html)).toContain('Short post')
    })

    test('X names the images past the limit of the rules this channel has', () => {
        const media = Array.from({ length: 6 }, (_, index) => ({ assetId: `asset-${index}` }))
        const html = renderFidelity({
            contractId: 'x',
            profile: xChannelProfile,
            text: 'Four is the limit',
            media,
        })
        expect(visibleText(html)).toContain('2 images past the 4-image limit')

        const updated = renderFidelity({
            contractId: 'x',
            profile: xGalleryChannelProfile,
            text: 'Twenty is the limit',
            media: Array.from({ length: 21 }, (_, index) => ({ assetId: `asset-${index}` })),
        })
        expect(visibleText(updated)).toContain('past the 20-image limit')
    })

    test('LinkedIn folds where its feed folds, not where its limit refuses', () => {
        const text = 'a'.repeat(300)
        const html = renderFidelity({
            contractId: 'linkedin',
            profile: linkedinChannelProfile,
            text,
        })

        expect(visibleText(html)).toContain('a'.repeat(210))
        expect(visibleText(html)).not.toContain('a'.repeat(211))
        // A fold hides nothing from publishing, so nothing is left out.
        expect(html).not.toContain('data-preview-left-out')
    })
})

// The feed counts its images and draws its own card: five images with a four-image feed show
// four and a count, and a platform without cards keeps the link as plain text.
describe('preview media and links', () => {
    test('preview renders cleanly without a redundant narrow-frame toggle', () => {
        for (const contractId of ['x', 'linkedin', 'instagram']) {
            const html = renderFidelity({ contractId, profile: xChannelProfile, text: 'Hello' })
            expect(html).toContain('data-publication-draft-preview')
            expect(html).not.toContain('data-preview-mobile-toggle')
        }
    })

    test('X shows a link card for the first link in the text', () => {
        const html = renderFidelity({
            contractId: 'x',
            profile: xChannelProfile,
            text: 'Read https://example.com/notes/2026 today',
        })
        expect(html).toContain('data-link-card')
        expect(visibleText(html)).toContain('example.com')
    })

    test('Instagram keeps a link as plain text', () => {
        const html = renderFidelity({
            contractId: 'instagram',
            profile: instagramChannelProfile,
            text: 'Read https://example.com/notes/2026 today',
        })
        expect(html).not.toContain('data-link-card')
    })
})

// A thread message is a post of its own: it carries its own attachments, draws them under
// its own text, and is named on its own when they go past its limit.
describe('preview thread media', () => {
    function renderThread(input: {
        readonly thread: readonly Record<string, unknown>[]
        readonly threadMedia?: readonly (readonly Record<string, unknown>[])[]
    }) {
        return renderToStaticMarkup(
            <LanguageProvider>
                <PublicationDraftPreview
                    channel={channel}
                    execution={
                        {
                            kind: 'built_in',
                            contractId: 'x',
                            revision: 'post-v3',
                        } as unknown as ChannelListItem['execution']
                    }
                    profile={xChannelProfile}
                    media={[]}
                    threadMedia={input.threadMedia as never}
                    postContent="First message"
                    postTitle=""
                    targetContent="First message"
                    target={{ media: [], thread: input.thread }}
                />
            </LanguageProvider>
        )
    }

    function imageReference(assetId: string) {
        return {
            asset: {
                id: assetId,
                projectId: 'relay-project',
                originalFilename: `${assetId}.png`,
                defaultAccessibilityText: null,
                state: 'ready',
            },
            representations: [
                {
                    id: `${assetId}-original`,
                    kind: 'original',
                    state: 'ready',
                    family: 'image',
                    contentType: 'image/png',
                    width: 400,
                    height: 400,
                    byteSize: 1,
                    processorId: null,
                    recipeJson: null,
                    isAnimated: false,
                },
            ],
        }
    }

    test('draws each message’s own attachment under its own text', () => {
        const html = renderThread({
            thread: [{ text: 'Second message' }, { text: 'Third message' }],
            threadMedia: [[imageReference('asset-2')], []],
        })
        const second = html.indexOf('data-thread-message="2"')
        const strip = html.indexOf('data-thread-message-media="true"')
        const third = html.indexOf('data-thread-message="3"')
        expect(second).toBeGreaterThan(-1)
        // The strip belongs to the second message alone: it sits between the two messages.
        expect(strip).toBeGreaterThan(second)
        expect(strip).toBeLessThan(third)
        expect(html).toContain('/media/asset-2/content')
    })

    test('a reply previews the description written for its own picture', () => {
        const html = renderThread({
            thread: [
                { text: 'Reply', media: [{ assetId: 'kite', accessibilityText: 'A green kite' }] },
            ],
            threadMedia: [[imageReference('kite')]],
        })
        expect(html).toContain('alt="A green kite"')
    })

    test('an earlier Instagram carousel counts only photos that fit the channel', () => {
        const images = Array.from({ length: 11 }, (_, i) => imageReference('photo-' + i))
        const html = renderToStaticMarkup(
            <LanguageProvider>
                <PublicationDraftPreview
                    channel={channel}
                    execution={{ kind: 'built_in', contractId: 'instagram' }}
                    profile={instagramCarouselChannelProfile}
                    media={images as never}
                    postContent="Travel"
                    postTitle=""
                    target={{ media: images.map(({ asset }) => ({ assetId: asset.id })) }}
                />
            </LanguageProvider>
        )
        expect(visibleText(html)).toContain('1 of 10')
    })

    test('names the message whose own attachments go past its limit', () => {
        const media = Array.from({ length: 5 }, (_, index) => ({ assetId: `asset-${index}` }))
        const html = renderThread({
            thread: [{ text: 'Second message', media }],
            threadMedia: [media.map(item => imageReference(item.assetId))],
        })
        expect(html).toContain('/media/asset-3/content')
        expect(html).not.toContain('/media/asset-4/content')
        expect(visibleText(html)).toContain('1 images past the 4-image limit in message 2')
    })
})
