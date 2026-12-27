import type en from '../messages/en.json'

export type Word = keyof typeof en

/** A message in the language of the browser; `$1` in it takes the substitution. */
export function say(key: Word, substitution?: string): string {
    return chrome.i18n.getMessage(key, substitution)
}
