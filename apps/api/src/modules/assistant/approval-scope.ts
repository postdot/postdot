import { parseAssistantReferences } from '@postdot/core'

import { studioContextProjectId } from './prompt'
import { contextPrefix, notePrefix } from './view'

const choicePrefix = /^\[Studio choice: \d+\]\n/

/** What the person wrote themselves, newest first: a choice they pressed is words of the model. */
export function ownWords(userTexts: readonly string[]): string[] {
    return userTexts
        .map(text => text.replace(contextPrefix, '').replace(notePrefix, ''))
        .filter(body => !choicePrefix.test(body))
}

/**
 * Projects the person has put in scope for writes (ADR-105): the project open in Studio on their
 * newest message, plus every project they @-referenced in their own messages. Choice replies are
 * model-authored options, so their references never widen the scope.
 *
 * `userTexts` lists the person's stored messages, newest first, including the Studio context line.
 */
export function trustedWriteProjects(userTexts: readonly string[]): ReadonlySet<string> {
    const trusted = new Set<string>()
    const active = userTexts.length === 0 ? undefined : studioContextProjectId(userTexts[0]!)
    if (active !== undefined) trusted.add(active)
    for (const text of userTexts) {
        // A note on skipped images may sit between the context line and a choice marker.
        const body = text.replace(contextPrefix, '').replace(notePrefix, '')
        if (choicePrefix.test(body)) continue
        for (const reference of parseAssistantReferences(body)) {
            if (reference.kind === 'project' && reference.id !== reference.projectId) continue
            trusted.add(reference.projectId)
        }
    }
    return trusted
}
