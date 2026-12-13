import { expect, test } from 'bun:test'

import { memoryInstallationGuidance } from './assistant-memory'

// GH #196: a switch blocked by the installation leads an administrator straight to it, and
// never offers that way to someone who cannot change it.
test('an administrator who meets the installation switch off is shown the way to it', () => {
    expect(memoryInstallationGuidance({ installationOff: true, isInstanceAdmin: true })).toBe(
        'installation-admin-link'
    )
})

test('someone who cannot change the installation reads why the switch is off, without a link', () => {
    expect(memoryInstallationGuidance({ installationOff: true, isInstanceAdmin: false })).toBe(
        'installation-short'
    )
})

test('a running installation shows the usual memory description at every role', () => {
    for (const isInstanceAdmin of [false, true]) {
        expect(memoryInstallationGuidance({ installationOff: false, isInstanceAdmin })).toBe(
            'description'
        )
    }
})
