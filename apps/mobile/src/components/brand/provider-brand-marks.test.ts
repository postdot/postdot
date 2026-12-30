import { describe, expect, it } from 'bun:test'

import {
    isProviderBrandId,
    providerBrandMark,
    providerBrandMarks,
    providerBrandPathData,
    providerLabel,
    providerLabels,
} from './provider-brand-marks'

// The 27 built-in publishing providers from apps/web/src/providers/registry.ts,
// plus the manual and custom HTTP gates.
const expectedIds = [
    'bluesky',
    'mastodon',
    'misskey',
    'pixelfed',
    'linkedin',
    'x',
    'instagram',
    'facebook',
    'youtube',
    'tiktok',
    'threads',
    'pinterest',
    'reddit',
    'discord',
    'slack',
    'telegram',
    'matrix',
    'discourse',
    'lemmy',
    'nostr',
    'dailydev',
    'devto',
    'ghost',
    'hashnode',
    'medium',
    'wordpress',
    'micropub',
    'manual',
    'custom_http',
] as const

describe('provider brand marks', () => {
    it('resolves all 27 built-in providers plus manual and custom_http', () => {
        expect(Object.keys(providerBrandMarks).sort()).toEqual([...expectedIds].sort())
        for (const id of expectedIds) {
            expect(isProviderBrandId(id)).toBe(true)
            expect(providerBrandMark(id)).not.toBeNull()
            expect(providerLabel(id)).not.toBeNull()
            expect(providerLabel(id)!.length).toBeGreaterThan(0)
        }
    })

    it('has no fixed color that disappears on a dark screen', () => {
        const light = (hex: string) =>
            [1, 3, 5]
                .map(at => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
                .map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
                .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0)
        const dark = light('#202020')
        const faded = expectedIds.flatMap(id =>
            providerBrandMark(id)!.elements.flatMap(({ fill }) =>
                fill?.startsWith('#') &&
                fill.length === 7 &&
                (light(fill) + 0.05) / (dark + 0.05) < 2.2
                    ? [`${id} ${fill}`]
                    : []
            )
        )
        expect(faded).toEqual([])
    })

    it('gives every provider a real, distinct path drawing', () => {
        const signatures = new Set<string>()
        for (const id of expectedIds) {
            const mark = providerBrandMark(id)!
            expect(mark.width).toBeGreaterThan(0)
            expect(mark.height).toBeGreaterThan(0)
            expect(mark.elements.length).toBeGreaterThan(0)
            const paths = providerBrandPathData(id)
            expect(paths).not.toBeNull()
            expect(paths!.length).toBeGreaterThan(0)
            for (const d of paths!) {
                // Real vector geometry, not a placeholder rectangle or letter.
                expect(d.length).toBeGreaterThan(20)
                expect(/^[Mm]/.test(d)).toBe(true)
            }
            const signature = paths!.join('|')
            expect(signatures.has(signature)).toBe(false)
            signatures.add(signature)
        }
        expect(signatures.size).toBe(expectedIds.length)
    })

    it('never references a gradient or pattern fill that needs a defs block', () => {
        for (const [id, mark] of Object.entries(providerBrandMarks)) {
            for (const element of mark.elements) {
                const fill = 'fill' in element ? element.fill : undefined
                expect(
                    fill?.startsWith('url(#') ?? false,
                    `${id} fill ${fill} has no defs to resolve against`
                ).toBe(false)
            }
        }
    })

    it('keeps a display label for every mark', () => {
        expect(Object.keys(providerLabels).sort()).toEqual([...expectedIds].sort())
        expect(providerLabels.bluesky).toBe('Bluesky')
        expect(providerLabels.custom_http).toBe('Custom HTTP')
    })

    it('returns null for hand-set channels with no built-in profile', () => {
        expect(isProviderBrandId('manual-message')).toBe(false)
        expect(providerBrandMark('manual-message')).toBeNull()
        expect(providerBrandPathData('manual-message')).toBeNull()
        expect(providerLabel('manual-message')).toBeNull()
        expect(providerBrandMark('')).toBeNull()
    })
})
