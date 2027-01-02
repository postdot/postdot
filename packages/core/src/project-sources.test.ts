import { expect, test } from 'bun:test'

import { serviceOfCard } from './project-sources'

test('a card reads from Slack or publishes on it, never one for the other', () => {
    expect(serviceOfCard('slack-read')).toBe('slack')
    expect(serviceOfCard('slack')).toBeUndefined()
    expect(serviceOfCard('google-drive')).toBe('google-drive')
    expect(serviceOfCard('bluesky')).toBeUndefined()
})
