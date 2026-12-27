import { expect, test } from 'bun:test'

import { createManifest } from '../manifest'

test('asks for no more than SPEC-031 justifies', () => {
    const manifest = createManifest('1.0.0')
    expect(manifest.permissions?.toSorted()).toEqual([
        'activeTab',
        'contextMenus',
        'debugger',
        'identity',
        'scripting',
        'sidePanel',
        'storage',
        'tabs',
    ])
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.content_scripts).toBeUndefined()
    // No page and no other extension may talk to it.
    expect(manifest.externally_connectable).toBeUndefined()
    expect(manifest.web_accessible_resources).toBeUndefined()
})

test('asks Firefox for the same, and tells it what goes to the server of the person', () => {
    const manifest = createManifest('1.0.0', 'firefox')
    expect(manifest.permissions?.toSorted()).toEqual([
        'activeTab',
        'contextMenus',
        'identity',
        'scripting',
        'storage',
    ])
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.optional_permissions).toEqual(['tabs'])
    expect(manifest.browser_specific_settings.gecko.data_collection_permissions.required).toEqual([
        'browsingActivity',
        'websiteContent',
    ])
    // Firefox runs no service worker of an extension, and shows the panel in its sidebar.
    expect(manifest.background).toEqual({ scripts: ['worker.js'], type: 'module' })
    expect(manifest.sidebar_action.default_panel).toBe('panel.html')
})
