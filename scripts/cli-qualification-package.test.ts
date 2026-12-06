import { describe, expect, test } from 'bun:test'

import { isNpmVersionPublished, resolveCliPackageSource } from './cli-qualification-package'

describe('resolveCliPackageSource', () => {
    test('uses the local tarball without querying npm outside released mode', async () => {
        let queried = false
        const source = await resolveCliPackageSource({
            released: false,
            packageSpec: '@postdot/cli@0.2.0',
            manifestVersion: '0.2.0',
            isVersionPublished: async () => {
                queried = true
                return true
            },
        })
        expect(queried).toBe(false)
        expect(source).toEqual({
            kind: 'local-tarball',
            version: '0.2.0',
            reason: 'source-run',
        })
    })

    test('installs from npm in released mode once the manifest version is published', async () => {
        const source = await resolveCliPackageSource({
            released: true,
            packageSpec: '@postdot/cli@0.2.0',
            manifestVersion: '0.2.0',
            isVersionPublished: async (name, version) => {
                expect(name).toBe('@postdot/cli')
                expect(version).toBe('0.2.0')
                return true
            },
        })
        expect(source).toEqual({
            kind: 'registry',
            spec: '@postdot/cli@0.2.0',
            version: '0.2.0',
        })
    })

    test('packs the local tarball in released mode while the manifest version awaits npm publication', async () => {
        const source = await resolveCliPackageSource({
            released: true,
            packageSpec: '@postdot/cli@0.2.0',
            manifestVersion: '0.2.0',
            isVersionPublished: async () => false,
        })
        expect(source).toEqual({
            kind: 'local-tarball',
            version: '0.2.0',
            reason: 'pending-npm-release',
        })
    })

    test('keeps registry installation for versions other than the repository manifest', async () => {
        let queried = false
        const source = await resolveCliPackageSource({
            released: true,
            packageSpec: '@postdot/cli@0.1.0-alpha.5',
            manifestVersion: '0.2.0',
            isVersionPublished: async () => {
                queried = true
                return false
            },
        })
        expect(queried).toBe(false)
        expect(source).toEqual({
            kind: 'registry',
            spec: '@postdot/cli@0.1.0-alpha.5',
            version: '0.1.0-alpha.5',
        })
    })

    test('propagates registry lookup failures instead of falling back silently', async () => {
        await expect(
            resolveCliPackageSource({
                released: true,
                packageSpec: '@postdot/cli@0.2.0',
                manifestVersion: '0.2.0',
                isVersionPublished: async () => {
                    throw new Error('Registry lookup failed (HTTP 503)')
                },
            })
        ).rejects.toThrow('HTTP 503')
    })
})

describe('isNpmVersionPublished', () => {
    test('detects published, missing, 404 and failing registry responses', async () => {
        expect(
            await isNpmVersionPublished('@postdot/cli', '0.2.0', async url => {
                expect(String(url)).toBe('https://registry.npmjs.org/%40postdot%2Fcli')
                return Response.json({ versions: { '0.1.0': {}, '0.2.0': {} } })
            })
        ).toBe(true)

        expect(
            await isNpmVersionPublished('@postdot/cli', '0.3.0', async () =>
                Response.json({ versions: { '0.1.0': {}, '0.2.0': {} } })
            )
        ).toBe(false)

        expect(
            await isNpmVersionPublished(
                '@postdot/cli',
                '0.1.0',
                async () => new Response('Not Found', { status: 404 })
            )
        ).toBe(false)

        await expect(
            isNpmVersionPublished(
                '@postdot/cli',
                '0.2.0',
                async () => new Response('Unavailable', { status: 503 })
            )
        ).rejects.toThrow('HTTP 503')
    })
})
