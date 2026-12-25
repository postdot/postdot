// cspell:ignore Éditions mple puis dormir
import { describe, expect, it } from 'bun:test'

import {
    firstAddressIn,
    isPubliclyPublished,
    checkLinksPageContent,
    emptyLinksPage,
    linksPageAccents,
    linksPageAddress,
    linksPageNameProblem,
    linksPageNetwork,
    linksPageProfileAddress,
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

    it('knows an email and a phone number as people write them', () => {
        expect(linksPageAddress('hello@example.com')).toBe('mailto:hello@example.com')
        expect(linksPageAddress('+33 6 12 34 56 78')).toBe('tel:+33612345678')
        expect(linksPageAddress('(555) 010-2030')).toBe('tel:5550102030')
        expect(linksPageAddress('192.0.2.10')).toBe('https://192.0.2.10/')
        expect(linksPageAddress('user@example.com/path')).toBeNull()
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
        const customServer = { kind: 'declarative_http', contractId: 'my-server' }
        expect(post(linksPageNetwork(customServer))).toBe(false)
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

describe('what the person wrote', () => {
    const link = { id: 'a', label: ' Shop ', url: 'example.com', featured: false }

    it('is tidied before it is kept', () => {
        const { content, problems } = checkLinksPageContent({
            ...emptyLinksPage,
            title: '  Field\n notes ',
            links: [link],
            channelIds: ['one', 'one'],
        })
        expect(problems).toEqual([])
        expect(content.title).toBe('Field notes')
        expect(content.links).toEqual([{ ...link, label: 'Shop', url: 'https://example.com/' }])
        expect(content.channelIds).toEqual(['one'])
    })

    it('names each link to correct', () => {
        const { problems } = checkLinksPageContent({
            ...emptyLinksPage,
            description: 'x'.repeat(281),
            links: [
                { ...link, featured: true },
                { id: 'b', label: '', url: 'javascript:alert(1)', featured: true },
            ],
        })
        expect(problems).toEqual([
            { field: 'description', problem: 'too_long' },
            { field: 'links', problem: 'featured' },
            { field: 'label', linkId: 'b', problem: 'empty' },
            { field: 'url', linkId: 'b', problem: 'address' },
        ])
    })
})

describe('the profile of a channel', () => {
    const account = {
        externalAccountId: 'id-1',
        externalAccountName: '@field.notes',
        destinationId: null,
        endpointOrigin: 'https://social.example',
    }

    it('comes from the account it publishes to', () => {
        const profile = (network: string | null) =>
            linksPageProfileAddress({ network, websiteUrl: null, account })
        expect(profile('instagram')).toBe('https://www.instagram.com/field.notes/')
        expect(profile('mastodon')).toBe('https://social.example/@field.notes')
        expect(profile('linkedin')).toBeNull()
        expect(profile('slack')).toBeNull()
        expect(profile(null)).toBeNull()
    })

    it('is the website of the channel only when it is on that network', () => {
        const typed = (network: string, websiteUrl: string) =>
            linksPageProfileAddress({ network, websiteUrl, account })
        expect(typed('linkedin', 'https://www.linkedin.com/company/field')).toBe(
            'https://www.linkedin.com/company/field'
        )
        expect(typed('linkedin', 'https://fieldnotes.example')).toBeNull()
        expect(typed('x', 'https://fieldnotes.example')).toBe('https://x.com/field.notes')
    })

    it('never makes an address from a display name', () => {
        expect(
            linksPageProfileAddress({
                network: 'x',
                websiteUrl: null,
                account: { ...account, externalAccountName: 'Field Notes' },
            })
        ).toBeNull()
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
