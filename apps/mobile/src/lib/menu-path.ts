import type { MenuItem } from '../components/primitives/menu-types'

/**
 * The submenu a path leads to, or undefined at the start. A path whose end is
 * gone stops at the last submenu that is still there: a menu may change while
 * it is open.
 */
export function submenuAt(
    groups: readonly (readonly MenuItem[])[],
    path: readonly string[]
): MenuItem | undefined {
    let found: MenuItem | undefined
    let items: readonly MenuItem[] = groups.flat()
    for (const id of path) {
        const next = items.find(item => item.id === id && (item.items?.length ?? 0) > 0)
        if (next === undefined) return found
        found = next
        items = next.items ?? []
    }
    return found
}

const VALUE_MAX = 16

/** The current value beside a label: a long one would break the label in the middle of a word. */
export function shortValue(value: string): string {
    const letters = [...value]
    return letters.length <= VALUE_MAX
        ? value
        : `${letters
              .slice(0, VALUE_MAX - 1)
              .join('')
              .trimEnd()}…`
}
