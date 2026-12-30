/**
 * What a person lets the Assistant do in a project without asking them. It saves a question and
 * gives no right: roles, keys, reviews, cadence and budgets are checked as before.
 */

/** One line of the page each. What has no family here always asks. */
export const permissionFamilies = ['write', 'plan', 'publish', 'reply', 'delete', 'spend'] as const
export type PermissionFamily = (typeof permissionFamilies)[number]

export type PermissionChoice = 'ask' | 'alone'

/** Losing something and spending ask at every level: only their own line changes that. */
export const cautiousFamilies: readonly PermissionFamily[] = ['delete', 'spend']

export const permissionLevels = ['each', 'essential', 'alone'] as const
export type PermissionLevel = (typeof permissionLevels)[number]

const everyday = permissionFamilies.filter(family => !cautiousFamilies.includes(family))

/** What a level says for every family. */
export function choicesOfLevel(level: PermissionLevel): Record<PermissionFamily, PermissionChoice> {
    const alone = (family: PermissionFamily) =>
        everyday.includes(family) &&
        (level === 'alone' || (level === 'essential' && family === 'write'))
    return Object.fromEntries(
        permissionFamilies.map(family => [family, alone(family) ? 'alone' : 'ask'])
    ) as Record<PermissionFamily, PermissionChoice>
}

/** Where everybody starts. */
export const defaultPermissions = choicesOfLevel('essential')

/** The level these choices amount to, or null when the person mixed them. */
export function levelOfChoices(
    choices: Readonly<Record<PermissionFamily, PermissionChoice>>
): PermissionLevel | null {
    return (
        permissionLevels.find(level => {
            const wanted = choicesOfLevel(level)
            // Asking each time is a promise about everything.
            const families = level === 'each' ? permissionFamilies : everyday
            return families.every(family => choices[family] === wanted[family])
        }) ?? null
    )
}

/** A card may offer to remember the answer for these, and for nothing else. */
export const canRemember = (family: PermissionFamily) => everyday.includes(family)

export const isPermissionFamily = (value: unknown): value is PermissionFamily =>
    permissionFamilies.some(family => family === value)
export const isPermissionLevel = (value: unknown): value is PermissionLevel =>
    permissionLevels.some(level => level === value)
export const isPermissionChoice = (value: unknown): value is PermissionChoice =>
    value === 'ask' || value === 'alone'

/** The permissions of one person in one project, as the page shows them. */
export interface ProjectPermissions {
    readonly projectId: string
    readonly level: PermissionLevel | null
    readonly families: readonly {
        readonly family: PermissionFamily
        readonly choice: PermissionChoice
        /** When the person chose it; null while it is where everybody starts. */
        readonly chosenAt: number | null
    }[]
    /** The browser extension is at work here, under the level chosen in it. */
    readonly inExtension: boolean
}

/** What a conversation says of a permission, under the action it is about. */
export type PermissionNote = {
    /** `allowed`: saved with the card just answered. `used`: the action went without a card. */
    readonly kind: 'allowed' | 'used'
    readonly family: PermissionFamily
    readonly project: { readonly id: string; readonly name: string }
    /** What was chosen before, which Undo puts back; null when nothing was. */
    readonly before?: PermissionChoice | null
}

export function readPermissionNote(value: unknown): PermissionNote | null {
    if (typeof value !== 'object' || value === null) return null
    const { kind, family, project, before } = value as Record<string, unknown>
    if ((kind !== 'allowed' && kind !== 'used') || !isPermissionFamily(family)) return null
    if (typeof project !== 'object' || project === null) return null
    const { id, name } = project as Record<string, unknown>
    if (typeof id !== 'string' || typeof name !== 'string') return null
    return {
        kind,
        family,
        project: { id, name },
        ...(kind === 'allowed' ? { before: isPermissionChoice(before) ? before : null } : {}),
    }
}
