import { expect, test } from 'bun:test'

import { createPostdotClient } from '@postdot/client'

import { linksPageRefusal, moveLink, readLinksPage, saveLinksPage } from './links-page'
import { createShowcaseFetcher, showcaseServerUrl } from './showcase'

const projectId = 'showcase-project'
const open = () =>
    createPostdotClient(showcaseServerUrl, {
        fetcher: createShowcaseFetcher() as Parameters<typeof createPostdotClient>[1] extends
            | { fetcher?: infer F }
            | undefined
            ? NonNullable<F>
            : never,
    })

test('one change keeps the rest of the page', async () => {
    const client = open()
    const { page } = await readLinksPage(client, projectId)
    await saveLinksPage(client, projectId, page, { content: { title: 'Northwind' } })
    const after = (await readLinksPage(client, projectId)).page
    expect(after.content).toEqual({ ...page.content, title: 'Northwind' })
})

test('a change made on an older page is refused', async () => {
    const client = open()
    const { page } = await readLinksPage(client, projectId)
    await saveLinksPage(client, projectId, page, { enabled: false })
    const late = await saveLinksPage(client, projectId, page, { enabled: true }).catch(
        (error: unknown) => error
    )
    expect(linksPageRefusal(late)).toBe('links_page_changed')
})

test('a link moves one place, and stops at the ends', async () => {
    const { links } = (await readLinksPage(open(), projectId)).page.content
    const ids = (list: typeof links) => list.map(link => link.id)
    expect(ids(moveLink(links, 'visit', -1))).toEqual(['visit', 'shop', 'mail'])
    expect(ids(moveLink(links, 'mail', 1))).toEqual(ids(links))
})
