import { afterEach, describe, expect, test } from 'bun:test'

import { MobileApiError } from './api'
import { sourceRefusal, readSources, sourceState, type ProjectSource } from './project-sources'
import { studioMessage, type Say } from './studio-messages'

const say: Say = (key, params = {}) => studioMessage('en', key, params, String)
const source: ProjectSource = {
    id: 'one',
    kind: 'site',
    name: 'Documentation',
    address: 'https://docs.example/',
    state: 'ready',
    problem: null,
    ours: false,
    lastReadAt: Date.UTC(2026, 11, 30, 7),
    nextRefreshAt: null,
    documentCount: 46,
    createdAt: 0,
}
const connection = {
    serverUrl: 'https://postdot.example',
    credentials: { kind: 'session', cookie: 'a=b' },
} as unknown as Parameters<typeof readSources>[0]
const real = globalThis.fetch
afterEach(() => {
    globalThis.fetch = real
})
const answers = (status: number, body: object) => {
    globalThis.fetch = (async () => Response.json(body, { status })) as unknown as typeof fetch
}

describe('the sources of a project on the phone', () => {
    test('a server that does not know them shows no way to them', async () => {
        answers(404, { error: { code: 'not_found', message: 'Not found' } })
        expect(await readSources(connection, 'garden')).toBeNull()
        // Sources without their screens: nothing says whether one is ours.
        answers(200, { sources: [{ id: 'one', name: 'Site' }], canManage: true })
        expect(await readSources(connection, 'garden')).toBeNull()
        answers(200, { sources: [source], canManage: true })
        expect((await readSources(connection, 'garden'))?.sources).toHaveLength(1)
    })

    test('a failure is said apart, with what still serves', () => {
        expect(sourceRefusal(new MobileApiError(422, 'unreachable_address', ''))).toBe(
            'source_not_added_message'
        )
        const state = sourceState(
            { ...source, state: 'failed', problem: 'unreachable' },
            say,
            'en',
            'UTC'
        )
        expect(state.problem).toBe(say('source_error_unreachable_message'))
        expect(state.text).toContain(say('source_old_copy_message'))
        expect(
            sourceState({ ...source, documentCount: 0, state: 'reading' }, say, 'en', 'UTC')
        ).toEqual({
            busy: true,
            problem: null,
            text: say('source_first_reading_message'),
        })
    })
})
