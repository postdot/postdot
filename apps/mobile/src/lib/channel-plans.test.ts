import { describe, expect, it } from 'bun:test'

import {
    channelTimes,
    parsePlans,
    plansFor,
    plansFromPublications,
    planSummary,
    withPlan,
} from './channel-plans'
import { civilFromTimestamp } from './dates'

const nine = { year: 2027, month: 1, day: 7, hour: 9, minute: 0 }
const noon = { ...nine, hour: 12 }
const at = (hour: number) => Date.UTC(2027, 0, 7, hour)

describe('channel plans', () => {
    it('forgets a channel that goes back to the time and the way of the others', () => {
        const own = withPlan({}, 'x', { civil: noon, delivery: 'manual' })
        const timeOnly = withPlan(own, 'x', { delivery: undefined })
        expect(timeOnly).toEqual({ x: { civil: noon } })
        expect(withPlan(timeOnly, 'x', { civil: undefined })).toEqual({})
        expect(plansFor({ x: { civil: noon }, y: { civil: nine } }, ['y'])).toEqual({
            y: { civil: nine },
        })
    })

    it('gives each channel its time and leaves a draft without one', () => {
        const result = channelTimes({
            channelIds: ['a', 'b', 'c'],
            plans: { b: { civil: noon }, c: { civil: null } },
            shared: nine,
            timeZone: 'UTC',
        })
        expect(result.ok && [...result.times]).toEqual([
            ['a', at(9)],
            ['b', at(12)],
            ['c', null],
        ])
        expect(result.ok && planSummary(result.times)).toEqual({ first: at(9), others: 1 })
    })

    it('names the channel whose time has passed, and only looks at times in use', () => {
        const input = { channelIds: ['a', 'b'], shared: nine, timeZone: 'UTC', after: at(10) }
        expect(channelTimes({ ...input, plans: { b: { civil: noon } } })).toEqual({
            ok: false,
            channelId: 'a',
            reason: 'past',
        })
        expect(
            channelTimes({ ...input, plans: { a: { civil: noon }, b: { civil: noon } } }).ok
        ).toBe(true)
    })

    it('opens an existing post on the times its channels have', () => {
        const plans = plansFromPublications(
            [
                { channelId: 'a', scheduledAt: at(9) + 30_000 },
                { channelId: 'b', scheduledAt: at(12) },
                { channelId: 'c', scheduledAt: null },
            ],
            at(9),
            'UTC'
        )
        expect(plans).toEqual({ b: { civil: noon }, c: { civil: null } })
        expect(plansFromPublications([{ channelId: 'a', scheduledAt: null }], null, 'UTC')).toEqual(
            {}
        )
    })

    it('reads back what it stored and drops the rest', () => {
        const read = (value: unknown) =>
            value !== undefined ? civilFromTimestamp(at(9), 'UTC') : null
        expect(
            parsePlans(
                { a: { civil: nine }, b: { civil: null }, c: { delivery: 'manual' }, d: 4, e: {} },
                read
            )
        ).toEqual({ a: { civil: nine }, b: { civil: null }, c: { delivery: 'manual' } })
    })
})
