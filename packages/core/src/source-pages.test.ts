import { expect, test } from 'bun:test'

import { pageOfLink, type SourcePage } from './source-pages'

const page = (id: string, address: string | null, over: Partial<SourcePage> = {}): SourcePage => ({
    id,
    projectId: 'project',
    sourceId: 'source',
    sourceName: 'Guide',
    kind: 'page',
    title: 'Guide',
    address,
    passage: '',
    opened: true,
    private: true,
    ...over,
})

test('a link of an answer finds the private copy it stands on, at its part', () => {
    const file = 'https://drive.google.com/open?id=guide'
    const pages = [
        page('one', file),
        page('two', `${file}#2`),
        page('site', 'https://example.com/', { private: false }),
        page('note', null, { kind: 'note' }),
    ]
    expect(pageOfLink(pages, `${file}#2`)?.id).toBe('two')
    expect(pageOfLink(pages.slice(1), file)?.id).toBe('two')
    expect(pageOfLink(pages, 'https://example.com/')).toBeUndefined()
    expect(pageOfLink(pages, 'https://drive.google.com/open?id=other')).toBeUndefined()
    expect(pageOfLink(undefined, file)).toBeUndefined()
})
