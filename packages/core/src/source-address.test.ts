import { describe, expect, test } from 'bun:test'

import { readSourceAddress } from './source-address'
import { pagesOfAnswer, type SourcePage } from './source-pages'

describe('readSourceAddress', () => {
    test.each([
        ['github.com/park/rules', 'github', 'park/rules', 'https://github.com/park/rules'],
        [
            'https://www.github.com/park/rules.git',
            'github',
            'park/rules',
            'https://github.com/park/rules',
        ],
        [
            ' http://github.com/park/rules/tree/main/docs#top ',
            'github',
            'park/rules',
            'https://github.com/park/rules',
        ],
        [
            'gitlab.com/group/sub/rules/-/tree/main',
            'gitlab',
            'group/sub/rules',
            'https://gitlab.com/group/sub/rules',
        ],
    ] as const)('%s is a repository', (typed, service, name, address) => {
        expect(readSourceAddress(typed)).toEqual({ kind: 'repository', service, name, address })
    })

    test.each([
        ['rules.fr', 'rules.fr', null],
        ['HTTP://Docs.Rules.fr/', 'docs.rules.fr', null],
        ['docs.rules.fr/installer', 'docs.rules.fr', 'https://docs.rules.fr/installer'],
        ['docs.rules.fr/?page=2#a', 'docs.rules.fr', 'https://docs.rules.fr/?page=2'],
        // Nobody's repository: a person, and a page of GitHub itself.
        ['github.com/park', 'github.com', 'https://github.com/park'],
        ['github.com/features/actions', 'github.com', 'https://github.com/features/actions'],
    ] as const)('%s is on the web', (typed, host, page) => {
        expect(readSourceAddress(typed)).toEqual({
            kind: 'web',
            host,
            site: `https://${host}/`,
            page,
        })
    })

    test.each([
        '',
        'rules',
        'rules.',
        'the site of rules.fr',
        'ftp://rules.fr',
        'https://me:secret@rules.fr',
        'rules.fr:8443',
        'localhost:3000',
        'javascript:alert(1)',
    ])('%s is not an address', typed => {
        expect(readSourceAddress(typed)).toBeNull()
    })
})

describe('pagesOfAnswer', () => {
    const page = (id: string, passage: string, opened = false): SourcePage => ({
        id,
        projectId: 'p',
        sourceId: 's',
        sourceName: 'Documentation',
        kind: 'site',
        title: `Page ${id}`,
        address: `https://docs.example/${id}`,
        passage,
        opened,
    })

    test('keeps what was opened, once, with the sentence the answer came from', () => {
        const found = page('wind', 'The wind sensor goes in port W.')
        const opened = page('wind', 'Read this first. The battery lasts fourteen months.', true)
        expect(
            pagesOfAnswer('The battery lasts fourteen months.', [
                found,
                page('rain', 'Rain.'),
                opened,
            ])
        ).toMatchObject([{ id: 'wind', passage: 'The battery lasts fourteen months.' }])
    })

    test('keeps what the answer names when nothing was opened, and the first ones otherwise', () => {
        const read = ['a', 'b', 'c', 'd'].map(id => page(id, `About ${id}.`))
        expect(pagesOfAnswer('See https://docs.example/c', read).map(({ id }) => id)).toEqual(['c'])
        expect(pagesOfAnswer('Yes.', read).map(({ id }) => id)).toEqual(['a', 'b'])
    })
})
