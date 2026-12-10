/**
 * Who may open a project's browser (SPEC-022 PR 5).
 *
 * A project browser session is a shared credential: whoever opens the panel
 * sees the pages the project is signed in to. Project editors and owners open
 * it by default, because a project's login is team state unless an owner says
 * otherwise. One installation setting narrows that to owners only; it is
 * runtime configuration, so an environment variable only seeds the first value
 * until an administrator saves one.
 *
 * Viewers never open the panel: a logged-in page is not project content and can
 * disclose an inbox, a bank or a customer record.
 */

export const projectBrowserAccessLevels = ['editors', 'owners'] as const

export type ProjectBrowserAccessLevel = (typeof projectBrowserAccessLevels)[number]

/** Editors and owners, the decided default, not a value to revisit per project. */
export const defaultProjectBrowserAccessLevel: ProjectBrowserAccessLevel = 'editors'

/** Studio shows these words; API clients and the CLI accept the identifiers. */
export const projectBrowserAccessLabels: Readonly<Record<ProjectBrowserAccessLevel, string>> = {
    editors: 'Editors and owners',
    owners: 'Owners only',
}

export function isProjectBrowserAccessLevel(value: unknown): value is ProjectBrowserAccessLevel {
    return (
        typeof value === 'string' &&
        (projectBrowserAccessLevels as readonly string[]).includes(value)
    )
}

/**
 * Reads an environment seed such as `POSTDOT_BROWSER_ACCESS=owners`.
 * Unknown values are ignored so a typo cannot silently lock a project's browser
 * away from the editors who were using it.
 */
export function parseProjectBrowserAccessLevel(
    value: string | undefined
): ProjectBrowserAccessLevel | undefined {
    if (value === undefined) return undefined
    const normalized = value.trim().toLowerCase()
    if (normalized === 'editors' || normalized === 'editors-and-owners') return 'editors'
    if (normalized === 'owners' || normalized === 'owners-only') return 'owners'
    return undefined
}

/**
 * The project role a browser request needs. Access is an enumerated level, so
 * one function maps it to the role the access store already understands.
 */
export function projectBrowserRequiredRole(level: ProjectBrowserAccessLevel): 'editor' | 'owner' {
    return level === 'owners' ? 'owner' : 'editor'
}
