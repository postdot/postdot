/**
 * What the browser is told about the extension. Every permission is justified in SPEC-031: adding
 * one there first is the rule, because the browser shows it to the person who installs.
 */
export function createManifest(version: string): chrome.runtime.ManifestV3 {
    const icons = { 16: 'icon-16.png', 32: 'icon-32.png', 48: 'icon-48.png', 128: 'icon-128.png' }
    return {
        manifest_version: 3,
        name: 'Postdot',
        description: '__MSG_description__',
        default_locale: 'en',
        version,
        minimum_chrome_version: '120',
        icons,
        action: { default_title: '__MSG_menu_page__', default_icon: icons },
        background: { service_worker: 'worker.js', type: 'module' },
        side_panel: { default_path: 'panel.html' },
        permissions: ['activeTab', 'contextMenus', 'identity', 'scripting', 'sidePanel', 'storage'],
        // Only the address of the person's own server is ever requested, when they pair.
        optional_host_permissions: ['https://*/*', 'http://*/*'],
        content_security_policy: {
            extension_pages:
                "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'",
        },
    }
}
