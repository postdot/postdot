import { describe, expect, it } from 'bun:test'

import {
    firstAddressIn,
    isPubliclyPublished,
    linksPageAccents,
    linksPageAddress,
    linksPageNameProblem,
    linksPagePostLabel,
    suggestLinksPageName,
} from './links-page'

describe('the name in the address', () => {
    it('comes from the project, whatever its letters', () => {
        expect(suggestLinksPageName('  Les Éditions du Quai !')).toBe('les-editions-du-quai')
        expect(suggestLinksPageName('ملاحظات')).toBe('')
        expect(suggestLinksPageName('API')).toBe('')
    })

    it('says what is wrong with a name', () => {
        expect(linksPageNameProblem('field-notes')).toBeNull()
        expect(linksPageNameProblem('ab')).toBe('length')
        for (const name of ['-field', 'field--notes', 'Field', 'field.notes', 'fi/eld'])
            expect(linksPageNameProblem(name)).toBe('characters')
        expect(linksPageNameProblem('dashboard')).toBe('reserved')
    })
})

describe('the address of a link', () => {
    it('takes web, mail and phone addresses, as people type them', () => {
        expect(linksPageAddress('example.com/shop')).toBe('https://example.com/shop')
        expect(linksPageAddress(' http://example.com ')).toBe('http://example.com/')
        expect(linksPageAddress('mailto:hello@example.com')).toBe('mailto:hello@example.com')
        expect(linksPageAddress('tel:+33612345678')).toBe('tel:+33612345678')
    })

    it('refuses what would run code, leak a password or open nothing', () => {
        for (const typed of [
            'javascript:alert(1)',
            'JaVaScRiPt:alert(1)',
            'data:text/html,hi',
            'file:///etc/passwd',
            'https://user:secret@example.com',
            'https://exa mple.com',
            'java\nscript:alert(1)',
            'mailto:nobody',
            'intranet',
            '',
        ])
            expect(linksPageAddress(typed)).toBeNull()
    })
})

describe('what is public already', () => {
    const post = (
        network: string | null,
        content = {},
        externalUrl: string | null = 'https://a.b/1'
    ) => isPubliclyPublished({ network, content, externalUrl, removed: false })

    it('follows the setting of each network', () => {
        expect(post('mastodon')).toBe(true)
        for (const visibility of ['unlisted', 'private', 'direct'])
            expect(post('mastodon', { visibility })).toBe(false)
        expect(post('youtube')).toBe(false)
        expect(post('youtube', { privacy: 'unlisted' })).toBe(false)
        expect(post('youtube', { privacy: 'public' })).toBe(true)
        expect(post('tiktok', { privacyLevel: 'SELF_ONLY' })).toBe(false)
        expect(post('ghost', { status: 'draft' })).toBe(false)
        expect(post('devto', { published: false })).toBe(false)
    })

    it('leaves out closed networks, removed posts and those without an address', () => {
        for (const network of ['discord', 'slack', 'matrix']) expect(post(network)).toBe(false)
        expect(post('telegram', {}, 'https://t.me/c/12/3')).toBe(false)
        expect(post('telegram', {}, 'https://t.me/fieldnotes/3')).toBe(true)
        expect(post('x', {}, null)).toBe(false)
        expect(post(null, {}, 'javascript:alert(1)')).toBe(false)
        expect(
            isPubliclyPublished({
                network: 'x',
                content: {},
                externalUrl: 'https://x.com/1',
                removed: true,
            })
        ).toBe(false)
    })
})

describe('a post on the page', () => {
    it('leads to the first address it names', () => {
        expect(firstAddressIn('Read it (https://example.com/a_(b)). Then https://c.d')).toBe(
            'https://example.com/a_(b)'
        )
        expect(firstAddressIn('Lire « https://example.com/été », puis dormir')).toBe(
            'https://example.com/%C3%A9t%C3%A9'
        )
        expect(firstAddressIn('Nothing here, not even example.com')).toBeNull()
    })

    it('is named by its title or its first words, never by the address', () => {
        expect(linksPagePostLabel(' Spring ', 'text')).toBe('Spring')
        expect(linksPagePostLabel(null, 'New issue\n\nhttps://example.com/1 is out')).toBe(
            'New issue is out'
        )
        const long = linksPagePostLabel(null, 'word '.repeat(60))
        expect(long.endsWith('word…')).toBe(true)
        expect([...long].length).toBeLessThanOrEqual(111)
    })
})

it('keeps white text readable on every accent', () => {
    const luminance = (hex: string) => {
        const [r, g, b] = [1, 3, 5].map(at => {
            const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255
            return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
        }) as [number, number, number]
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    for (const accent of Object.values(linksPageAccents))
        expect(1.05 / (luminance(accent) + 0.05)).toBeGreaterThanOrEqual(4.5)
})
