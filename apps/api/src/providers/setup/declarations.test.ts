import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { X_REQUIRED_SCOPES } from '@postdot/x'

import { providerSetupDeclaration, providerSetupDeclarations } from './declarations'

const docsDirectory = join(
    import.meta.dir,
    '../../../../..',
    'apps/docs/content/docs/(guides)/(studio)/providers'
)

describe('provider setup declarations', () => {
    test('lists each provider once, in the order Studio shows', () => {
        const ids = providerSetupDeclarations.map(declaration => declaration.providerId)
        expect(new Set(ids).size).toBe(ids.length)
        expect(ids).toEqual([
            'linkedin',
            'x',
            'facebook',
            'instagram',
            'youtube',
            'threads',
            'tiktok',
            'pinterest',
            'reddit',
        ])
    })

    test('takes the scopes from the package that requests them', () => {
        const x = providerSetupDeclaration('x')
        expect(x?.scopes).toEqual([...X_REQUIRED_SCOPES])
        // A provider whose flow changes a scope changes the checklist with it.
        expect(x?.scopes).toContain('tweet.write')
        const linkedin = providerSetupDeclaration('linkedin')
        expect(linkedin?.scopes).toContain('w_member_social')
        expect(linkedin?.scopes).toContain('rw_organization_admin')
        // The union holds a shared scope once.
        expect(linkedin?.scopes.filter(scope => scope === 'openid')).toHaveLength(1)
        for (const declaration of providerSetupDeclarations) {
            expect(declaration.scopes.length).toBeGreaterThan(0)
            expect(new Set(declaration.scopes).size).toBe(declaration.scopes.length)
        }
    })

    test('gives a callback only where this installation receives the redirect', () => {
        for (const declaration of providerSetupDeclarations) {
            if (declaration.credential === 'token') {
                // The platform's own flow issues the token: Postdot serves no redirect.
                expect(declaration.callbackPath).toBeNull()
            } else {
                expect(declaration.callbackPath).toBe(
                    `/api/oauth/${declaration.providerId}/callback`
                )
            }
        }
    })

    test('points every checklist at a published guide', () => {
        for (const declaration of providerSetupDeclarations) {
            const file = join(docsDirectory, `${declaration.guide}.mdx`)
            expect({ guide: declaration.guide, exists: existsSync(file) }).toEqual({
                guide: declaration.guide,
                exists: true,
            })
        }
    })
})
