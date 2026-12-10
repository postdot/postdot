import { describe, expect, test } from 'bun:test'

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
