import { parseAssistantReferences } from '@postdot/core'

import { contextPrefix, notePrefix } from './view'

const studioContextProjectId = /^\[Studio context: [^\]]*\(id ([A-Za-z0-9_-]{1,100})\),/
const choicePrefix = /^\[Studio choice: \d+\]\n/

/**
 * Projects the person has put in scope for writes (ADR-105): the project open in Studio on their
 * newest message, plus every project they @-referenced in their own messages. Choice replies are
 * model-authored options, so their references never widen the scope.
 *
 * `userTexts` lists the person's stored messages, newest first, including the Studio context line.
 */
export function trustedWriteProjects(userTexts: readonly string[]): ReadonlySet<string> {
    const trusted = new Set<string>()
    const active = userTexts.length === 0 ? undefined : studioContextProjectId.exec(userTexts[0]!)
    if (active?.[1] !== undefined) trusted.add(active[1])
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
