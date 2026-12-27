/**
 * What the browser is told about the extension. Every permission is justified in SPEC-031: adding
 * one there first is the rule, because the browser shows it to the person who installs.
 */
export type BrowserFamily = 'chromium' | 'firefox'

/** The keys Firefox and its relatives (Zen, LibreWolf) read, which Chromium does not know. */
interface FirefoxManifest extends Omit<chrome.runtime.ManifestV3, 'background'> {
    readonly background: { readonly scripts: readonly string[]; readonly type: 'module' }
    readonly sidebar_action: {
        readonly default_title: string
        readonly default_panel: string
        readonly default_icon: Readonly<Record<number, string>>
        readonly open_at_install: boolean
    }
    readonly browser_specific_settings: {
        readonly gecko: {
            readonly id: string
            readonly strict_min_version: string
            readonly data_collection_permissions: { readonly required: readonly string[] }
        }
    }
}

export function createManifest(version: string): chrome.runtime.ManifestV3
export function createManifest(version: string, family: 'firefox'): FirefoxManifest
export function createManifest(
    version: string,
    family: BrowserFamily
): chrome.runtime.ManifestV3 | FirefoxManifest
export function createManifest(
    version: string,
    family: BrowserFamily = 'chromium'
): chrome.runtime.ManifestV3 | FirefoxManifest {
    const icons = { 16: 'icon-16.png', 32: 'icon-32.png', 48: 'icon-48.png', 128: 'icon-128.png' }
    const common = {
        manifest_version: 3 as const,
        name: 'Postdot',
        description: '__MSG_description__',
        default_locale: 'en',
        version,
        icons,
        action: { default_title: '__MSG_action__', default_icon: icons },
        // Asked for once, when the person connects: every site, or their own server alone, then each
        // site they choose.
        optional_host_permissions: ['<all_urls>', 'https://*/*', 'http://*/*'],
        // The only frame is Studio, whose address is the person's own.
        content_security_policy: {
            extension_pages:
                "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src https: http:",
        },
    }
    const permissions = ['activeTab', 'contextMenus', 'identity', 'scripting', 'storage'] as const
    if (family === 'firefox')
        return {
            ...common,
            permissions: [...permissions],
            // Asked for with the sites: which page is in front.
            optional_permissions: ['tabs'],
            background: { scripts: ['worker.js'], type: 'module' },
            sidebar_action: {
                default_title: 'Postdot',
                default_panel: 'panel.html',
                default_icon: icons,
                open_at_install: false,
            },
            browser_specific_settings: {
                gecko: {
                    id: 'extension@postdot.app',
                    strict_min_version: '140.0',
                    // Never to us: the page they open to the Assistant goes to their own server, and
                    // from there to the AI model it uses.
                    data_collection_permissions: {
                        required: ['browsingActivity', 'websiteContent'],
                    },
                },
            },
        }
    return {
        ...common,
        // `debugger` cannot be optional. The browser announces it, and shows a bar while it serves.
        permissions: [...permissions, 'debugger', 'sidePanel', 'tabs'],
        minimum_chrome_version: '120',
        background: { service_worker: 'worker.js', type: 'module' },
        side_panel: { default_path: 'panel.html' },
    }
}
