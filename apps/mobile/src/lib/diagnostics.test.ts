import { expect, it } from 'bun:test'

import { byUrgency, withOlder, type Problem } from './diagnostics'
import { testFailure, typedPort } from './installation-email'
import { studioMessage, type Say } from './studio-messages'

const say: Say = (key, params = {}) => studioMessage('en', key, params, String)

it('puts what is broken before what works', () => {
    const checks = (['skipped', 'ok', 'failed', 'warning'] as const).map(status => ({
        id: status,
        status,
        summary: '',
    }))
    expect(byUrgency(checks).map(({ id }) => id)).toEqual(['failed', 'warning', 'ok', 'skipped'])
})

it('adds the older problems once, though the pages moved', () => {
    const problem = (id: string): Problem => ({
        id,
        occurredAt: 1,
        source: 'email',
        code: '',
        message: '',
        projectId: null,
        subjectType: null,
        subjectId: null,
    })
    const read = withOlder(
        { items: [problem('c'), problem('b')], nextCursor: 'b' },
        { items: [problem('b'), problem('a')], nextCursor: null }
    )
    expect(read.items.map(({ id }) => id)).toEqual(['c', 'b', 'a'])
    expect(read.nextCursor).toBeNull()
})

it('takes only a port for a port', () => {
    expect(['587', ' 25 ', '0', '65536', '5x', ''].map(typedPort)).toEqual([
        587,
        25,
        null,
        null,
        null,
        null,
    ])
})

it('says why the test message was refused, with the words of the mail server', () => {
    expect(testFailure({ accepted: true }, say)).toBeNull()
    const refused = testFailure(
        { accepted: false, reason: 'authentication', serverReply: '535 no' },
        say
    )
    expect(refused).toContain(say('smtp_test_authentication'))
    expect(refused).toContain('535 no')
})
