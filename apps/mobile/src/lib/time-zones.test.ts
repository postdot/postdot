import { describe, expect, it } from 'bun:test'

import { findTimeZones, timeZones } from './time-zones'

describe('time zones', () => {
    it('are all real ones', () => {
        for (const timeZone of timeZones)
            expect(() => new Intl.DateTimeFormat('en', { timeZone })).not.toThrow()
        expect(timeZones.length).toBeGreaterThan(400)
    })

    it('are found by a part of their name', () => {
        expect(findTimeZones('são paulo', 'UTC')).toEqual(['America/Sao_Paulo'])
        expect(findTimeZones('paris', 'UTC')).toEqual(['Europe/Paris'])
        expect(findTimeZones('', 'Asia/Tokyo')[0]).toBe('Asia/Tokyo')
    })
})
