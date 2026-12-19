import { describe, expect, test } from 'bun:test'

import { exitSurfaceProps } from './index'

describe('exitSurfaceProps', () => {
    test('a leaving element leaves every query and interaction surface at once', () => {
        expect(exitSurfaceProps(false)).toEqual({ 'aria-hidden': true, inert: true })
    })

    test('a present element keeps its natural surface', () => {
        expect(exitSurfaceProps(true)).toEqual({})
    })
})
