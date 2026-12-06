// cspell:ignore campan strasse citta

import { expect, test } from 'bun:test'

import { createAssistantConversationStore } from './assistant-conversation-store'
import { createAssistantSearchStore } from './assistant-search-store'
import { closeTestDatabase, openTestDatabase } from './testing'

async function withSearch(
    run: (
        search: ReturnType<typeof createAssistantSearchStore>,
        conversations: ReturnType<typeof createAssistantConversationStore>
    ) => Promise<void>
) {
    const { database } = await openTestDatabase()
    try {
        const insert = database.sql.statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?1, ?2, 1, 100, 100)`
        )
        await insert.run('ada', 'ada@postdot.test')
        await insert.run('bo', 'bo@postdot.test')
        await run(createAssistantSearchStore(database), createAssistantConversationStore(database))
    } finally {
        await closeTestDatabase(database)
    }
}

test('ranks title matches first and finds the latest matching message', async () => {
    await withSearch(async (search, conversations) => {
        await conversations.create('ada', 'title', 'model', 100)
        await conversations.patch('ada', 'title', { title: 'Editorial review' })
        await conversations.create('ada', 'body', 'model', 200)
        await conversations.patch('ada', 'body', { title: 'Planning', pinned: true })
        await search.append({ userId: 'ada', id: 'body' }, 4, [
            { id: 2, timestamp: 100, text: 'First editorial draft.' },
            { id: 4, timestamp: 200, text: 'A new editorial collection is ready.' },
        ])
        await conversations.create('bo', 'body', 'model', 300)
        await search.append({ userId: 'bo', id: 'body' }, 6, [
            { id: 6, timestamp: 300, text: 'Private editorial notes.' },
        ])
        expect(await search.search('ada', 'editorial')).toEqual([
            { id: 'title', title: 'Editorial review', messageId: null, snippet: null },
            {
                id: 'body',
                title: 'Planning',
                messageId: '4',
                snippet: 'A new editorial collection is ready.',
            },
        ])
        expect((await search.search('bo', 'editorial')).map(row => row.messageId)).toEqual(['6'])
    })
})

test('matches literal words and prefixes across the supported languages', async () => {
    await withSearch(async (search, conversations) => {
        const key = { userId: 'ada', id: 'body' }
        await conversations.create(key.userId, key.id, 'model', 100)
        const words = ['announcement', 'édition', 'campaña', 'Straße', 'città'] // cspell:disable-line
        await search.append(key, 6, [
            { id: 5, timestamp: 100, text: words.join(' ') },
            { id: 6, timestamp: 110, text: 'Bearer fixtureCredential announcement' },
        ])
        for (const query of ['ANNOUNCEMENT', 'edition', 'campan', 'STRASSE', 'citta']) {
            expect(await search.search(key.userId, query)).toMatchObject([
                { id: key.id, messageId: '5', snippet: words.join(' ') },
            ])
        }
        expect(await search.search(key.userId, 'fixtureCredential')).toEqual([])
        expect(await search.search(key.userId, '" % _ !')).toEqual([])
    })
})

test('erasure removes hits and prevents old transcripts from being indexed again', async () => {
    await withSearch(async (search, conversations) => {
        const key = { userId: 'ada', id: 'body' }
        await conversations.create(key.userId, key.id, 'model', 100)
        await search.append(key, 5, [{ id: 5, timestamp: 100, text: 'Archived lighthouse.' }])
        expect(await search.search(key.userId, 'lighthouse')).toHaveLength(1)
        await search.erase(key.userId, 120)
        await search.append(key, 7, [
            { id: 6, timestamp: 115, text: 'Older lighthouse report.' },
            { id: 7, timestamp: 130, text: 'New harbor layout.' },
        ])
        expect(await search.search(key.userId, 'lighthouse')).toEqual([])
        expect(await search.search(key.userId, 'harbor')).toHaveLength(1)
        await conversations.remove(key.userId, key.id)
        await conversations.create(key.userId, key.id, 'model', 140)
        expect(await search.cursor(key)).toBe(0)
        expect(await search.search(key.userId, 'harbor')).toEqual([])
    })
})
