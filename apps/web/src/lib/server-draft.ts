import { useState, type Dispatch, type SetStateAction } from 'react'

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

/**
 * A form over data that can change while someone fills it in: their own save coming back, or a
 * colleague's. A field they touched keeps what they entered; the others follow the server.
 */
export function mergeServerDraft<Draft extends object>(
    before: Draft,
    current: Draft,
    after: Draft
): Draft {
    const merged = { ...after }
    for (const key of Object.keys(current) as (keyof Draft)[])
        if (!same(current[key], before[key])) merged[key] = current[key]
    return merged
}

/** The draft of such a form, and whether new server data arrived since the last render. */
export function useServerDraft<Draft extends object>(
    server: Draft,
    onServerChange?: () => void
): [Draft, Dispatch<SetStateAction<Draft>>] {
    const [state, setState] = useState({ server, draft: server })
    let { draft } = state
    if (!same(state.server, server)) {
        draft = mergeServerDraft(state.server, state.draft, server)
        setState({ server, draft })
        onServerChange?.()
    }
    const setDraft: Dispatch<SetStateAction<Draft>> = next =>
        setState(current => ({
            ...current,
            draft: typeof next === 'function' ? next(current.draft) : next,
        }))
    return [draft, setDraft]
}
