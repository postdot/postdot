import { voiceChoicesNeeded } from '@postdot/core'
import type { PostVersionsRecord } from '@postdot/db'

import type { ProjectVoice } from './voice'

/** What a model reads of how a project speaks: whether to show versions, and which way first. */
export function voiceLines(
    project: string,
    { known, ways, ripe }: ProjectVoice,
    plain: (text: string) => string
): string {
    const named = ways.map(way => `“${plain(way)}”`)
    return [
        known
            ? `How ${project} speaks is known: one text is enough, and propose_versions only when they ask for several.`
            : `Nothing says yet how ${project} speaks: when they want a post, call propose_versions at once, with what they told you, rather than one draft; a method that serves, named below, comes before it. Write first and ask after: at most one question, once they see the versions.`,
        named.length === 0
            ? ''
            : `Ways they took lately, newest first: ${named.join(', ')}. When you show versions, put ${named[0]} first, under that very name, with other ways after it. One choice is no rule.`,
        ripe === null
            ? ''
            : `They took “${plain(ripe.way)}” for ${ripe.posts.length} posts (${voiceChoicesNeeded} are enough): when they are done with what they asked, open_tools "voice", then call propose_voice once.`,
    ]
        .filter(line => line !== '')
        .join('\n')
}

/** The versions of a set and what became of them, for the model. */
export function versionsText(set: PostVersionsRecord, plain: (text: string) => string): string {
    const short = (text: string) => (text.length > 700 ? `${text.slice(0, 699)}…` : text)
    const list = set.versions.map(
        ({ name, texts }, index) =>
            `${index + 1} “${plain(name)}”: “${short(plain(Object.values(texts)[0] ?? ''))}”`
    )
    const after =
        set.chosen === null
            ? set.leftAt === null
                ? 'Nothing taken yet.'
                : 'They took none.'
            : set.channels.length === 0
              ? `They took ${set.chosen + 1}, waiting for a channel; once a channel exists, call take_version with id ${set.id}, versions [${set.chosen + 1}] and channels to put it there without writing it again.`
              : `They took ${set.chosen + 1}; to change its text now, edit_draft on it (publications ${Object.values(set.publications).join(', ')}).`
    return `versions ${set.id} about “${plain(set.subject)}”. ${list.join(' ')} ${after}`
}

/**
 * Rules that came from their words and that somebody took back on the page. Their old words are still
 * in the conversation, so this goes beside what they have just written.
 */
export function withdrawnLine(
    project: string,
    { withdrawn }: Pick<ProjectVoice, 'withdrawn'>,
    plain: (text: string) => string
): string {
    return withdrawn.length === 0
        ? ''
        : `Taken back on the page of ${project}, after they had said it here: ${withdrawn.map(rule => `“${plain(rule)}”`).join(', ')}. It does not hold any more: a post is in the language they talk to you in, unless a guideline or their message names another.`
}
