import { describe, expect, it } from 'bun:test'

import { parseSharedEventFrame, takeSharedEventFrames } from './assistant-events'

describe('shared event frames', () => {
    it('reads a committed turn event and ignores heartbeats and other names', () => {
        expect(
            parseSharedEventFrame(
                'event: turn\ndata: {"sequence":4,"position":2,"status":"running"}'
            )
        ).toEqual({ sequence: 4, position: 2, status: 'running' })
        expect(parseSharedEventFrame(': heartbeat')).toBeNull()
        expect(parseSharedEventFrame('event: other\ndata: {}')).toBeNull()
        expect(parseSharedEventFrame('event: turn\ndata: {oops')).toBeNull()
        expect(parseSharedEventFrame('event: turn\ndata: {"sequence":"4"}')).toBeNull()
    })

    it('splits a stream buffer into whole frames and keeps an unfinished tail', () => {
        const { frames, rest } = takeSharedEventFrames(
            'event: turn\ndata: {"sequence":1}\n\nevent: turn\ndata: {"sequence":2}\n\nevent: turn'
        )
        expect(frames).toHaveLength(2)
        expect(rest).toBe('event: turn')
    })

    it('joins data lines of one frame before parsing', () => {
        expect(
            parseSharedEventFrame(
                'event: turn\ndata: {"sequence":7,\ndata: "position":3,\ndata: "status":"running"}\n'
            )
        ).toEqual({ sequence: 7, position: 3, status: 'running' })
    })
})
