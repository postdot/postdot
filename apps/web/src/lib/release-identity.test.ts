import { expect, test } from 'bun:test'

import {
    compareReleaseIdentities,
    readReleaseIdentity,
    readStudioBuildIdentity,
} from './release-identity'

const known = { version: '0.1.0-alpha.8', revision: 'a'.repeat(40) }
const edge = { version: 'edge-bda8253', revision: `bda8253${'0'.repeat(33)}` }
const unknown = { version: null, revision: null }

test('compares every known field without claiming compatibility for incomplete identities', () => {
    expect(compareReleaseIdentities(known, { ...known })).toBe('match')
    expect(compareReleaseIdentities(edge, { ...edge })).toBe('match')
    expect(compareReleaseIdentities(edge, { ...edge, version: 'edge-1234567' })).toBe('mismatch')
    expect(compareReleaseIdentities(edge, { ...edge, version: '0.3.0' })).toBe('mismatch')
    expect(compareReleaseIdentities(known, { ...known, version: '0.1.0-alpha.9' })).toBe('mismatch')
    expect(compareReleaseIdentities(known, { ...known, revision: 'b'.repeat(40) })).toBe('mismatch')
    expect(compareReleaseIdentities(known, { ...known, revision: `${'a'.repeat(39)}b` })).toBe(
        'mismatch'
    )
    expect(compareReleaseIdentities(known, unknown)).toBe('unknown')
    expect(compareReleaseIdentities(unknown, known)).toBe('unknown')
    expect(compareReleaseIdentities(unknown, unknown)).toBe('unknown')
    expect(compareReleaseIdentities(known, { ...known, version: null })).toBe('unknown')
    expect(
        compareReleaseIdentities(
            { ...known, version: null },
            { ...known, revision: 'b'.repeat(40) }
        )
    ).toBe('mismatch')
    expect(
        compareReleaseIdentities({ ...known, revision: null }, { ...known, version: '0.2.0' })
    ).toBe('mismatch')
})

test('validates public API and build metadata while keeping unversioned builds explicit', () => {
    for (const valid of [
        known,
        { version: '0.3.0', revision: 'a'.repeat(40) },
        edge,
        { version: 'edge-bda8253', revision: null },
        { version: `edge-${'a'.repeat(40)}`, revision: 'a'.repeat(40) },
        unknown,
    ])
        expect(readReleaseIdentity(valid)).toEqual(valid)
    expect(readStudioBuildIdentity({})).toEqual(unknown)
    expect(readStudioBuildIdentity({ POSTDOT_VERSION: '', POSTDOT_REVISION: '' })).toEqual(unknown)
    expect(
        readStudioBuildIdentity({
            POSTDOT_VERSION: known.version,
            POSTDOT_REVISION: known.revision,
        })
    ).toEqual(known)
    expect(
        readStudioBuildIdentity({
            POSTDOT_VERSION: edge.version,
            POSTDOT_REVISION: edge.revision,
        })
    ).toEqual(edge)
    expect(readStudioBuildIdentity({ POSTDOT_REVISION: known.revision })).toEqual({
        ...known,
        version: null,
    })
    for (const value of [
        null,
        {},
        { version: null },
        { version: 'latest', revision: null },
        { version: 'edge', revision: null },
        { version: 'edge-', revision: null },
        { version: 'edge-123456', revision: null },
        { version: 'edge-BDA8253', revision: null },
        { version: 'edge-123456g', revision: null },
        { version: 'edge-latest', revision: null },
        { version: 'edge-bda8253-dirty', revision: null },
        { version: `edge-${'a'.repeat(41)}`, revision: null },
        { version: 'v0.3.0', revision: null },
        { version: '0.3', revision: null },
        { version: known.version, revision: 'short' },
    ])
        expect(() => readReleaseIdentity(value)).toThrow('Invalid build identity')
    for (const version of ['not-a-version', 'edge', 'edge-short', 'v0.3.0'])
        expect(() => readStudioBuildIdentity({ POSTDOT_VERSION: version })).toThrow(
            'Invalid build identity'
        )
})
