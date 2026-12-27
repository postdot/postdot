import {
    defaultPageAutonomy,
    optInNetwork,
    type OptInNetwork,
    type PageAutonomy,
} from '@postdot/core/page-actions'

import { webAddress } from './capture'
import { permissionFor, settingsKey, type Connection } from './connection'

/**
 * What the person decided once, and may change at any moment, even while the Assistant works
 * (SPEC-031). It is read again before each action.
 */
export interface Settings {
    readonly autonomy: PageAutonomy
    /** Every site, or only those in the list. */
    readonly sites: 'all' | readonly string[]
    /** The networks whose rules forbid it, which the person turned on. */
    readonly networks: readonly OptInNetwork[]
}

export const defaultSettings: Settings = {
    autonomy: defaultPageAutonomy,
    sites: 'all',
    networks: [],
}

export async function savedSettings(): Promise<Settings> {
    const stored = await chrome.storage.local.get<Record<string, Settings>>(settingsKey)
    return { ...defaultSettings, ...stored[settingsKey] }
}

export async function changeSettings(change: Partial<Settings>): Promise<void> {
    await navigator.locks.request('postdot-settings', async () => {
        await chrome.storage.local.set({
            [settingsKey]: { ...(await savedSettings()), ...change },
        })
    })
}

/** Every web page: pictures of a page need this very form. */
export const everySite: chrome.permissions.Permissions = {
    origins: ['<all_urls>'],
    permissions: ['tabs'],
}

/** Why the Assistant does not work on a page, or null when it does. */
export type Closed = 'nothing' | 'postdot' | 'network' | 'site' | 'permission'

/** A final dot in a host name leads to the same server. */
const hostOf = (address: string) => new URL(address).hostname.replace(/\.+$/, '')

export function closedBySettings(
    address: string | undefined,
    settings: Settings,
    connection: Pick<Connection, 'origin' | 'studio'>
): Exclude<Closed, 'permission'> | null {
    const known = webAddress(address)
    if (known === '') return 'nothing'
    const { origin } = new URL(known)
    const host = hostOf(known)
    // In the person's own Postdot, the Assistant could allow itself what it asks.
    if ([connection.origin, connection.studio].some(own => hostOf(own) === host)) return 'postdot'
    const network = optInNetwork(known)
    if (network !== null && !settings.networks.includes(network)) return 'network'
    return settings.sites === 'all' || settings.sites.includes(origin) ? null : 'site'
}

export async function closedPage(
    address: string | undefined,
    connection: Pick<Connection, 'origin' | 'studio'>
): Promise<Closed | null> {
    // Firefox lets the person take back the right to know which page is in front.
    if (!address && !(await chrome.permissions.contains({ permissions: ['tabs'] })))
        return 'permission'
    const closed = closedBySettings(address, await savedSettings(), connection)
    if (closed !== null) return closed
    const allowed = await chrome.permissions.contains(permissionFor(new URL(address!).origin))
    return allowed ? null : 'permission'
}
