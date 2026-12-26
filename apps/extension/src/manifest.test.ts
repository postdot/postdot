import { expect, test } from 'bun:test'

import { createManifest } from '../manifest'

test('asks for no more than SPEC-031 justifies', () => {
    const manifest = createManifest('1.0.0')
    expect(manifest.permissions?.toSorted()).toEqual([
        'activeTab',
        'contextMenus',
        'identity',
        'scripting',
        'sidePanel',
        'storage',
    ])
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.content_scripts).toBeUndefined()
    // No page and no other extension may talk to it.
    expect(manifest.externally_connectable).toBeUndefined()
    expect(manifest.web_accessible_resources).toBeUndefined()
})
