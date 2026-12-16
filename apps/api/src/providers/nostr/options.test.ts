import { expect, it } from 'bun:test'

import type { PrivateDestinationRule } from '@postdot/custom-http'

import { createNostrPublisherOptions } from './options'

it('carries the configured private-destination rules unchanged', () => {
    const rules: readonly PrivateDestinationRule[] = [
        { kind: 'cidr', cidr: '192.168.0.0/16', port: 7777, schemes: ['https'] },
        { kind: 'hostname', hostname: 'relay.internal', port: 443, schemes: ['https'] },
    ]

    expect(createNostrPublisherOptions(rules).privateDestinations).toBe(rules)
})
