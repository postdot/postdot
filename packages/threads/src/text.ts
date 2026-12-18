import { countGraphemes, foldText, type TextFold } from '@postdot/core'

import { THREADS_MAX_TEXT_LENGTH } from './contract'

export function countThreadsText(text: string): number {
    return countGraphemes(text)
}

/** Cuts the text where a Threads post stops publishing, which is also where it stops. */
export function foldThreadsText(text: string, limit: number = THREADS_MAX_TEXT_LENGTH): TextFold {
    return foldText(text, { count: countThreadsText, unit: 'graphemes', limit })
}
