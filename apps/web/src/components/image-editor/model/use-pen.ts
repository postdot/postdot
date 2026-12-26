import { PEN_AT_REST, penOf, type ImageDocument } from '@postdot/image-model'
import { useState } from 'react'

import type { History } from './use-history'

/** The pen of the shared model, kept for as long as the editor is open. */
export function usePen(history: History<ImageDocument>) {
    const [state, setState] = useState(PEN_AT_REST)
    return penOf(history, state, setState)
}
