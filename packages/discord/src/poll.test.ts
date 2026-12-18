import { expect, test } from 'bun:test'

import { DISCORD_POLL_LIMITS, discordPollError, readDiscordPoll } from './poll'

test('readDiscordPoll accepts a well-formed poll draft', () => {
    expect(
        readDiscordPoll({
            question: 'Favorite color?',
            answers: ['Red', 'Blue'],
            durationHours: 24,
            allowMultiselect: true,
        })
    ).toEqual({
        question: 'Favorite color?',
        answers: ['Red', 'Blue'],
        durationHours: 24,
        allowMultiselect: true,
    })
    expect(
        readDiscordPoll({ question: 'Q?', answers: ['A'], durationHours: 1 })
    ).toEqual({ question: 'Q?', answers: ['A'], durationHours: 1 })
})

test('readDiscordPoll keeps blank answers so the editor can show a precise message', () => {
    expect(
        readDiscordPoll({ question: 'Q?', answers: ['', 'B'], durationHours: 24 })
    ).toEqual({ question: 'Q?', answers: ['', 'B'], durationHours: 24 })
})

test('readDiscordPoll rejects malformed shapes', () => {
    expect(readDiscordPoll(null)).toBeNull()
    expect(readDiscordPoll('poll')).toBeNull()
    expect(readDiscordPoll([1, 2])).toBeNull()
    expect(readDiscordPoll({ answers: ['A'], durationHours: 24 })).toBeNull()
    expect(readDiscordPoll({ question: 1, answers: ['A'], durationHours: 24 })).toBeNull()
    expect(readDiscordPoll({ question: 'Q?', answers: 'A', durationHours: 24 })).toBeNull()
    expect(readDiscordPoll({ question: 'Q?', answers: [1], durationHours: 24 })).toBeNull()
    expect(readDiscordPoll({ question: 'Q?', answers: [], durationHours: 24 })).toBeNull()
    expect(
        readDiscordPoll({
            question: 'Q?',
            answers: Array(DISCORD_POLL_LIMITS.maxAnswers + 1).fill('x'),
            durationHours: 24,
        })
    ).toBeNull()
    expect(
        readDiscordPoll({ question: 'Q?', answers: ['A'], durationHours: '24' })
    ).toBeNull()
    expect(
        readDiscordPoll({ question: 'Q?', answers: ['A'], durationHours: 24, unknown: true })
    ).toBeNull()
})

test('discordPollError accepts a valid poll', () => {
    expect(
        discordPollError({ question: 'Q?', answers: ['A', 'B'], durationHours: 24 })
    ).toBeNull()
    expect(
        discordPollError({
            question: 'Q?',
            answers: ['A', 'B'],
            durationHours: 24,
            allowMultiselect: true,
        })
    ).toBeNull()
})

test('discordPollError rejects blank, duplicate, and over-long values', () => {
    expect(
        discordPollError({ question: '', answers: ['A'], durationHours: 24 })
    ).not.toBeNull()
    expect(
        discordPollError({ question: '  ', answers: ['A'], durationHours: 24 })
    ).not.toBeNull()
    expect(
        discordPollError({
            question: 'x'.repeat(DISCORD_POLL_LIMITS.maxQuestionLength + 1),
            answers: ['A'],
            durationHours: 24,
        })
    ).not.toBeNull()
    expect(
        discordPollError({ question: 'Q?', answers: [''], durationHours: 24 })
    ).not.toBeNull()
    expect(
        discordPollError({ question: 'Q?', answers: ['Same', 'Same'], durationHours: 24 })
    ).not.toBeNull()
    expect(
        discordPollError({
            question: 'Q?',
            answers: ['x'.repeat(DISCORD_POLL_LIMITS.maxAnswerLength + 1)],
            durationHours: 24,
        })
    ).not.toBeNull()
})

test('discordPollError rejects wrong answer counts', () => {
    expect(discordPollError({ question: 'Q?', answers: [], durationHours: 24 })).not.toBeNull()
    expect(
        discordPollError({
            question: 'Q?',
            answers: Array(DISCORD_POLL_LIMITS.maxAnswers + 1).fill('x'),
            durationHours: 24,
        })
    ).not.toBeNull()
})

test('discordPollError rejects out-of-range durations', () => {
    expect(
        discordPollError({ question: 'Q?', answers: ['A'], durationHours: 0 })
    ).not.toBeNull()
    expect(
        discordPollError({
            question: 'Q?',
            answers: ['A'],
            durationHours: DISCORD_POLL_LIMITS.maxDurationHours + 1,
        })
    ).not.toBeNull()
    expect(
        discordPollError({ question: 'Q?', answers: ['A'], durationHours: 1.5 })
    ).not.toBeNull()
})
