import { PEN_AT_REST, penOf } from '@postdot/image-model'
import { useState } from 'react'

import type { EditorHistory } from './history'

/** The pen of the shared model, kept for as long as the editor is open. */
export function usePen(history: EditorHistory) {
    const [state, setState] = useState(PEN_AT_REST)
    return penOf(history, state, setState)
}
