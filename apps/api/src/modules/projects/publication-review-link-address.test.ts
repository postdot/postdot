import { describe, expect, it } from 'bun:test'

import { reviewLinkAddress } from './publication-review-link-routes'

/**
 * The address an editor hands a client comes from the installation's configured
 * public address, the same one the notification emails link to. A Studio opened
 * through a proxy, a tunnel or a LAN name would otherwise hand out a host the
 * reviewer cannot reach.
 */
describe('review link addresses', () => {
    it('joins the configured origin with the page path', () => {
        expect(reviewLinkAddress('/review/token', 'https://postdot.example')).toBe(
            'https://postdot.example/review/token'
        )
    })

    it('keeps the base path of a subdirectory deployment', () => {
        expect(reviewLinkAddress('/review/token', 'https://postdot.example/postdot/')).toBe(
            'https://postdot.example/postdot/review/token'
        )
    })

    it('returns the path alone when no public address is configured', () => {
        expect(reviewLinkAddress('/review/token', undefined)).toBe('/review/token')
        expect(reviewLinkAddress('/review/token', '  ')).toBe('/review/token')
    })
})
