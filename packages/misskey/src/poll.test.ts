import { expect, test } from 'bun:test'

import { MISSKEY_POLL_LIMITS, misskeyPollError, readMisskeyPoll } from './poll'

test('readMisskeyPoll accepts a well-formed poll draft', () => {
    expect(readMisskeyPoll({ choices: ['Yes', 'No'], multiple: true, expiredAfter: 86_400_000 })).toEqual(
        { choices: ['Yes', 'No'], multiple: true, expiredAfter: 86_400_000 }
    )
    expect(readMisskeyPoll({ choices: ['Yes', 'No'] })).toEqual({ choices: ['Yes', 'No'] })
})

test('readMisskeyPoll keeps blank choices so the editor can show a precise message', () => {
    expect(readMisskeyPoll({ choices: ['', 'No'] })).toEqual({ choices: ['', 'No'] })
})

test('readMisskeyPoll rejects malformed shapes', () => {
    expect(readMisskeyPoll(null)).toBeNull()
    expect(readMisskeyPoll('poll')).toBeNull()
    expect(readMisskeyPoll([1, 2])).toBeNull()
    expect(readMisskeyPoll({ choices: 'Yes' })).toBeNull()
    expect(readMisskeyPoll({ choices: [1, 2] })).toBeNull()
    expect(readMisskeyPoll({ choices: ['Only'] })).toBeNull()
    expect(
        readMisskeyPoll({ choices: Array(MISSKEY_POLL_LIMITS.maxOptions + 1).fill('x') })
    ).toBeNull()
    expect(readMisskeyPoll({ choices: ['Yes', 'No'], unknown: true })).toBeNull()
    expect(readMisskeyPoll({ choices: ['Yes', 'No'], multiple: 'yes' })).toBeNull()
    expect(readMisskeyPoll({ choices: ['Yes', 'No'], expiredAfter: 'soon' })).toBeNull()
})

test('misskeyPollError accepts a valid poll', () => {
    expect(misskeyPollError({ choices: ['Yes', 'No'] })).toBeNull()
    expect(
        misskeyPollError({ choices: ['Yes', 'No'], multiple: true, expiredAfter: 86_400_000 })
    ).toBeNull()
})

test('misskeyPollError rejects blank, duplicate, and over-long choices', () => {
    expect(misskeyPollError({ choices: ['', 'No'] })).not.toBeNull()
    expect(misskeyPollError({ choices: ['  ', 'No'] })).not.toBeNull()
    expect(misskeyPollError({ choices: ['Same', 'Same'] })).not.toBeNull()
    expect(
        misskeyPollError({ choices: ['x'.repeat(MISSKEY_POLL_LIMITS.maxOptionLength + 1), 'No'] })
    ).not.toBeNull()
})

test('misskeyPollError rejects wrong choice counts', () => {
    expect(misskeyPollError({ choices: ['Only'] })).not.toBeNull()
    expect(
        misskeyPollError({ choices: Array(MISSKEY_POLL_LIMITS.maxOptions + 1).fill('x') })
    ).not.toBeNull()
})

test('misskeyPollError rejects out-of-range durations', () => {
    expect(misskeyPollError({ choices: ['Yes', 'No'], expiredAfter: 0 })).not.toBeNull()
    expect(
        misskeyPollError({
            choices: ['Yes', 'No'],
            expiredAfter: MISSKEY_POLL_LIMITS.maxExpiredAfterMs + 1,
        })
    ).not.toBeNull()
    expect(
        misskeyPollError({ choices: ['Yes', 'No'], expiredAfter: 1.5 })
    ).not.toBeNull()
})
