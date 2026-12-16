import type { Project } from '@postdot/client'

import { formatLocaleNumber } from '../../lib/dates'
import type { MobileLocale } from '../../lib/i18n'

/** Host part of a server address, for pills and rows that never wrap. */
export function serverHostLabel(serverUrl: string): string {
    return serverUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

export function currentProject(
    projects: readonly Project[],
    projectId: string | null
): Project | null {
    if (projectId === null) return null
    return projects.find(project => project.id === projectId) ?? null
}

/** Pending approvals badge text, in the locale numerals; undefined hides it. */
export function approvalBadgeText(count: number, locale: MobileLocale = 'en'): string | undefined {
    if (count <= 0) return undefined
    return count > 99 ? `${formatLocaleNumber(locale, 99)}+` : formatLocaleNumber(locale, count)
}
