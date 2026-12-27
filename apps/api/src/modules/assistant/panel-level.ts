import { parseAssistantReferences, type AssistantApprovalSnapshot } from '@postdot/core'
import type { PageAutonomy } from '@postdot/core/page-actions'

import { personRequests, type PersonRequest } from './person-request'
import { contextPrefix } from './view'

/**
 * The level chosen in the panel of the browser extension, for what the Assistant does in Postdot
 * itself (SPEC-031). The server decides here, from the words of the person and from what the action
 * touches. What the model says about it counts for nothing.
 */

type Reach = Extract<PersonRequest, 'publish' | 'remove' | 'change' | 'repeat'>

/**
 * What each tool does. One that is not named keeps its card at every level: who may see or do what,
 * the decision on a request for approval, and what costs money are for the person.
 */
const reaches: Readonly<Record<string, Reach>> = {
    schedule_publications: 'publish',
    retry_failed: 'publish',
    mark_published: 'publish',
    submit_for_approval: 'publish',
    set_publication_recurrence: 'repeat',
    cancel_publications: 'remove',
    cancel_post: 'remove',
    delete_post: 'remove',
    delete_draft: 'remove',
    delete_channel_set: 'remove',
    delete_signature: 'remove',
    archive_tag: 'remove',
    edit_draft: 'change',
    attach_media: 'change',
    duplicate_post: 'change',
    restore_post: 'change',
    restore_publications: 'change',
    set_post_campaign: 'change',
    create_tag: 'change',
    rename_tag: 'change',
    assign_tags: 'change',
    create_channel_set: 'change',
    rename_channel_set: 'change',
    create_signature: 'change',
    edit_signature: 'change',
}

/** Tools whose answer names the publications they made. */
export const makesPublications: ReadonlySet<string> = new Set(['create_draft', 'duplicate_post'])

export interface PanelAction {
    readonly level: PageAutonomy
    readonly tool: string
    /** The newest words of the person, without the choices the model offered them. */
    readonly said: string
    readonly snapshot: AssistantApprovalSnapshot
    /** Whether the Assistant read something from outside since then. */
    readonly readOutside: boolean
    /** The answers of the tools that made publications in this conversation. */
    readonly made: string
    readonly now: number
}

/** Closer than this, a post is on its way before anybody could look at it. */
const soonMs = 10 * 60_000

/** Whether the action goes without a card. */
export function goesAlone(action: PanelAction): boolean {
    const { level, tool, said, snapshot, now } = action
    const reach = reaches[tool]
    if (reach === undefined || level === 'each' || snapshot.crossProject === true) return false
    // Past the limit of a channel is for the person to agree to.
    if (snapshot.exceedCadence === true) return false
    const dated = snapshot.targets.some(({ state }) => !['', 'draft', 'cancelled'].includes(state))
    const leaves = reach === 'publish' || reach === 'repeat' || (reach === 'change' && dated)
    if (level === 'sending' && leaves) return false

    const { asks, later } = personRequests(said)
    const sends = asks.has('publish') || asks.has('plan')
    if (reach === 'publish') {
        if (!sends) return false
        const at = snapshot.scheduledAt
        const atOnce = tool === 'retry_failed' || (at !== undefined && at - now < soonMs)
        // Asked for tomorrow, it does not go now.
        if (atOnce && (!asks.has('publish') || later)) return false
    } else if (reach === 'change') {
        // Making a draft fit is part of planning it. Another text for what has a date is not.
        if (!asks.has('change') && !(sends && !dated)) return false
    } else if (!asks.has(reach)) return false

    // A page, or a quotation of one, may name other posts: only what was made here, or what the
    // person pointed at, goes on from there.
    const readSomething = action.readOutside || /^[ \t]*>/mu.test(said)
    return !readSomething || snapshot.targets.every(({ id }) => ours(id, action))
}

function ours(id: string, { said, snapshot, made }: PanelAction): boolean {
    if (id === 'new' || made.includes(id)) return true
    return parseAssistantReferences(said).some(
        reference => reference.id === id || reference.id === snapshot.post?.id
    )
}

const panelMessage =
    /; written in the browser extension, beside the page the person looks at(?:; message id [a-z0-9]+)?\]\n$/

/** Whether the person wrote this stored message in the panel of the extension. */
export function writtenInPanel(stored: string): boolean {
    return panelMessage.test(contextPrefix.exec(stored)?.[0] ?? '')
}
