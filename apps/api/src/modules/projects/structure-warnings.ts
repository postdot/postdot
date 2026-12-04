import {
    detectStructuredText,
    profileSupportsThread,
    proposeStructuredSplit,
    readPrimaryTargetText,
    type ChannelProfileDefinition,
} from '@postdot/core'
import { Type, type Static } from 'typebox'

import { commentPolicy } from '../../providers/registry'
import type { ManualStore } from './types'

/**
 * Agents sometimes write a whole thread, its reply and a quote for another account as one text
 * with `[Post 1/3]`-style markers. Writes stay accepted for API callers, with a warning that
 * carries the structured split; a caller that sends {@link structuredTextHeader} is refused
 * instead (the Studio assistant does).
 */
export const structuredTextHeader = 'postdot-structured-text'

const nullableText = Type.Union([Type.String(), Type.Null()])

export const structureWarningSchema = Type.Object(
    {
        code: Type.Literal('structure_in_text'),
        message: Type.String(),
        channelId: Type.String(),
        field: Type.Union([Type.Literal('source'), Type.Literal('target')]),
        proposal: Type.Object({
            messages: Type.Array(Type.Object({ text: Type.String(), note: nullableText }), {
                description:
                    'The first entry is the main text; the others go in the thread field, in order.',
            }),
            firstComment: Type.Union([Type.String(), Type.Null()], {
                description: 'Save it as the publication first comment.',
            }),
            separatePosts: Type.Array(Type.Object({ label: Type.String(), text: Type.String() }), {
                description:
                    'Text meant for another account, such as a quote: a separate post on that account’s channel.',
            }),
        }),
    },
    {
        description:
            'The text encodes a thread, a reply or a quote with markers on a channel that takes thread messages. Rewrite it with the structured fields. A request with the header postdot-structured-text: require is refused with 422 structured_text_required instead, and nothing is written.',
    }
)

export const structureWarningsSchema = Type.Optional(
    Type.Array(structureWarningSchema, { maxItems: 100 })
)

export type StructureWarning = Static<typeof structureWarningSchema>

export interface StructureCandidate {
    readonly channelId?: string
    readonly publicationId?: string
    readonly deliveryMode?: 'manual' | 'automatic'
    readonly targetContent?: Readonly<Record<string, unknown>>
}

const warningMessage =
    'This text writes a thread with markers. Put the first message in the text, the following ones in thread, the reply in the first comment, and each quote from another account in a separate post on that account’s channel.'

export async function findStructureWarnings(
    manual: ManualStore,
    input: {
        readonly projectId: string
        readonly subjectId: string
        readonly sourceText?: string | null
        readonly candidates: readonly StructureCandidate[]
    }
): Promise<StructureWarning[]> {
    const sourceDetection = input.sourceText ? detectStructuredText(input.sourceText) : null
    if (!sourceDetection && !input.candidates.some(candidate => candidate.targetContent)) return []
    const warnings: StructureWarning[] = []
    for (const candidate of input.candidates) {
        if (!sourceDetection && !candidate.targetContent) continue
        const resolved = await resolveChannel(manual, input, candidate)
        if (!resolved || !profileSupportsThread(resolved.profile)) continue
        const targetText = candidate.targetContent
            ? readPrimaryTargetText(resolved.profile, candidate.targetContent)
            : null
        const targetDetection = targetText ? detectStructuredText(targetText) : null
        const detection = targetDetection ?? (candidate.targetContent ? null : sourceDetection)
        if (!detection) continue
        const proposal = proposeStructuredSplit(detection, {
            thread: true,
            firstComment: resolved.firstComment,
        })
        if (!proposal) continue
        warnings.push({
            code: 'structure_in_text',
            message: warningMessage,
            channelId: resolved.channelId,
            field: targetDetection ? 'target' : 'source',
            proposal: {
                messages: proposal.messages.map(message => ({ ...message })),
                firstComment: proposal.firstComment,
                separatePosts: proposal.separatePosts.map(post => ({ ...post })),
            },
        })
    }
    return warnings
}

async function resolveChannel(
    manual: ManualStore,
    input: { readonly projectId: string; readonly subjectId: string },
    candidate: StructureCandidate
): Promise<{
    readonly channelId: string
    readonly profile: ChannelProfileDefinition
    readonly firstComment: boolean
} | null> {
    if (candidate.publicationId) {
        const editor = await manual.getPublicationEditorState(
            input.projectId,
            candidate.publicationId,
            input.subjectId
        )
        if (!editor) return null
        return {
            channelId: editor.channel.id,
            profile: editor.profile.profile,
            firstComment: takesFirstComment(
                editor.profile.profile,
                editor.publication.deliveryMode
            ),
        }
    }
    if (!candidate.channelId) return null
    const state = await manual.getChannelProfileState(
        input.projectId,
        candidate.channelId,
        input.subjectId
    )
    if (!state) return null
    return {
        channelId: candidate.channelId,
        profile: state.active.profile,
        firstComment: takesFirstComment(
            state.active.profile,
            state.channel.executionMode === 'manual' ? 'manual' : candidate.deliveryMode
        ),
    }
}

/** First comments are sent by Postdot, so only automatic delivery on a platform with them. */
function takesFirstComment(
    profile: ChannelProfileDefinition,
    deliveryMode: 'manual' | 'automatic' | undefined
): boolean {
    return (
        deliveryMode === 'automatic' &&
        profile.execution.kind === 'built_in' &&
        commentPolicy(profile.execution.contractId) !== undefined
    )
}

export function wantsStructuredText(request: Request): boolean {
    return request.headers.get(structuredTextHeader) === 'require'
}

const excerpt = (text: string) => {
    const line = text.replace(/\s+/g, ' ').trim()
    return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

/** The refusal for strict callers: what to send instead, in words a model can act on. */
export function structureRefusal(warnings: readonly StructureWarning[]) {
    const proposal = warnings[0]!.proposal
    const parts = [
        `Do not write thread markers in the text. Send ${proposal.messages.length} message(s): the first as the text, the rest as thread messages (${proposal.messages
            .map((message, index) => `${index + 1}: "${excerpt(message.text)}"`)
            .join('; ')}).`,
    ]
    if (proposal.firstComment !== null)
        parts.push(`Send the reply as the first comment: "${excerpt(proposal.firstComment)}".`)
    for (const post of proposal.separatePosts)
        parts.push(
            `"${post.label}" is meant for another account: create it as a separate post on that account’s channel, not in this thread.`
        )
    return {
        error: {
            code: 'structured_text_required',
            message: parts.join(' '),
            structureWarnings: [...warnings],
        },
    }
}
