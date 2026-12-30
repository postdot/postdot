import { parseAssistantReferences, type AssistantApprovalSnapshot } from '@postdot/core'
import type { PageAutonomy } from '@postdot/core/page-actions'

import { personRequests, type PersonRequest } from './person-request'
import { contextPrefix } from './view'

/**
 * Whether an action of the Assistant runs, asks or is refused. Studio, the phone and the browser
 * extension draw the answer; none of them decides. It comes from the words of the person, from what
 * the action touches and from the level chosen in the panel of the extension (SPEC-031). What the
 * model says about it counts for nothing.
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

interface PanelAction {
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

/** Whether an action asked for in the panel goes without a card. */
function goesAlone(action: PanelAction): boolean {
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

/** What was read and made in the conversation. */
export interface ConversationWork {
    /** Whether the Assistant read something from outside since the person last wrote. */
    readonly readOutside: boolean
    /** The answers of the tools that made publications in this conversation. */
    readonly made: string
}

export interface ActionFacts {
    readonly tool: string
    /** The tool has no card of its own inside the projects of the conversation. */
    readonly free: boolean
    readonly crossProject: boolean
    /** The newest words of the person, without the choices the model offered them. */
    readonly said: string
    /** The level of the panel, when the person wrote there. Read again at the last moment. */
    level(): Promise<PageAutonomy | null>
    /** What the action touches, looked up only when the answer depends on it. */
    look(): Promise<ConversationWork & { readonly snapshot: AssistantApprovalSnapshot }>
    now(): number
}

export type ActionDecision =
    | { readonly kind: 'run'; readonly snapshot?: AssistantApprovalSnapshot }
    | { readonly kind: 'ask'; readonly snapshot: AssistantApprovalSnapshot }

/** An action in Postdot itself. Rights, keys and limits are checked elsewhere, before and after. */
export async function decideAction(facts: ActionFacts): Promise<ActionDecision> {
    const { tool, free, crossProject, said } = facts
    const first = await facts.level()
    if (
        free &&
        !crossProject &&
        first !== 'each' &&
        (first === null || tool !== 'submit_for_approval')
    )
        return { kind: 'run' }
    const { snapshot, ...work } = await facts.look()
    const level = first === null ? null : await facts.level()
    if (level !== null && goesAlone({ level, tool, said, snapshot, ...work, now: facts.now() }))
        return { kind: 'run', snapshot }
    return { kind: 'ask', snapshot }
}

export interface PageActionFacts {
    readonly action: string
    /** What the extension says of the control, under the level the person chose there. */
    readonly wouldSubmit: boolean
    readonly risk?: string | undefined
    /** The address opened is a link of the page in front. */
    readonly linked: boolean
    /** The press has a control under it. */
    readonly onControl: boolean
    readonly level: PageAutonomy | null
    /** The person opened or named this site. */
    known(): Promise<boolean>
    /** The person asked to destroy something, in their own words. */
    destroys(): Promise<boolean>
}

/** An action on a page of the person's own browser: its level is chosen in the extension alone. */
export async function decideOnPage(
    facts: PageActionFacts
): Promise<'run' | 'run-destructive' | 'ask' | 'refuse'> {
    const { action, wouldSubmit, risk } = facts
    if (action === 'open') {
        // An address made up from what a page said could carry it away.
        if (!facts.linked && !(await facts.known())) return 'ask'
        return wouldSubmit ? 'ask' : 'run'
    }
    if (risk === 'payment') return 'refuse'
    if (risk === 'destructive' && facts.level !== 'each' && (await facts.destroys()))
        return 'run-destructive'
    // A site the person neither opened nor named was reached through a page.
    if ((action !== 'click' || facts.onControl) && !(await facts.known())) return 'ask'
    return wouldSubmit ? 'ask' : 'run'
}

const panelMessage =
    /; written in the browser extension, beside the page the person looks at(?:; message id [a-z0-9]+)?\]\n$/

/** Whether the person wrote this stored message in the panel of the extension. */
export function writtenInPanel(stored: string): boolean {
    return panelMessage.test(contextPrefix.exec(stored)?.[0] ?? '')
}
