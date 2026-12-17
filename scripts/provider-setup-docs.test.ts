import { expect, test } from 'bun:test'

import { xSetup } from '../apps/api/src/providers/x/setup'
import { renderSetupSection, setupDocsDeclarations, setupDocsDrift } from './provider-setup-docs'

test('every provider guide lists the steps its declaration declares', () => {
    expect(setupDocsDrift()).toEqual([])
})

test('a guide block states the callback, every scope and the review boundary', () => {
    const section = renderSetupSection(xSetup)
    expect(section).toContain('https://postdot.example/api/oauth/x/callback')
    for (const scope of xSetup.scopes) expect(section).toContain(`\`${scope}\``)
    expect(section).toContain('No review stands between the application and a connection.')
})

test('a platform the flow owns states that the installation serves no redirect', () => {
    const threads = setupDocsDeclarations.find(declaration => declaration.providerId === 'threads')
    expect(threads).toBeDefined()
    expect(renderSetupSection(threads!)).toContain('serves no redirect')
})
