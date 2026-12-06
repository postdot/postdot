import { useCallback } from 'react'

export function validatePeopleSearch(search: Record<string, unknown>): { person?: string } {
    return { person: typeof search.person === 'string' ? search.person : undefined }
}

export function usePeopleHighlight(person?: string) {
    const scrollToRow = useCallback((row: HTMLLIElement | null) => {
        row?.scrollIntoView({ block: 'nearest' })
    }, [])

    return (entry: 'member' | 'invitation', id: string) => {
        const highlighted = person === `${entry}:${id}`
        return {
            'aria-current': highlighted ? (true as const) : undefined,
            ref: highlighted ? scrollToRow : undefined,
        }
    }
}
