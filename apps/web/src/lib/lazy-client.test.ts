import { expect, test } from 'bun:test'

import { lazyClient } from './lazy-client'

test('builds the client on first use so importing a module needs no browser', () => {
    let built = 0
    const client = lazyClient(() => {
        built += 1
        return { origin: 'https://postdot.example' }
    })

    expect(built).toBe(0)
    expect(client.origin).toBe('https://postdot.example')
    expect(client.origin).toBe('https://postdot.example')
    expect(built).toBe(1)
})
