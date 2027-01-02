import {
    parseAssistantReferences,
    personGaveSourceAddress,
    wroteWords,
    type AssistantApprovalSnapshot,
} from '@postdot/core'
import {
    canRemember,
    defaultPermissions,
    type PermissionChoice,
    type PermissionFamily,
} from '@postdot/core/assistant-permissions'
import type { PageAutonomy } from '@postdot/core/page-actions'

import type { OutsideReads } from '../sources/source-reads'
import {
    offeredActions,
    ownRequestWords,
    personRequests,
    personWords,
    type PersonRequest,
} from './person-request'
import { contextPrefix } from './view'

/**
 * Whether an action of the Assistant runs, asks or is refused. Studio, the phone and the browser
 * extension draw the answer; none of them decides. It comes from the words of the person, from what
 * the action touches and from the level chosen in the panel of the extension (SPEC-031). What the
 * model says about it counts for nothing.
 */

type Reach = Extract<PersonRequest, 'publish' | 'remove' | 'change' | 'repeat' | 'reply'>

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
    remove_source: 'remove',
    archive_channel: 'remove',
    remove_feed: 'remove',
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
    add_source: 'change',
    rename_source: 'change',
    refresh_source: 'change',
    restore_source: 'change',
    create_channel: 'change',
    rename_channel: 'change',
    restore_channel: 'change',
    set_channel_cadence: 'change',
    update_project_settings: 'change',
    add_feed: 'change',
    reply_to_comment: 'reply',
}

/** What costs money. Its own line of the page counts, and nothing else does. */
const spends: ReadonlySet<string> = new Set(['generate_image', 'generate_video'])

/** Tools whose answer names the publications they made. */
export const makesPublications: ReadonlySet<string> = new Set(['create_draft', 'duplicate_post'])

interface PersonAction extends ConversationWork {
    readonly tool: string
    readonly said: string
    readonly snapshot: AssistantApprovalSnapshot
    readonly now: number
    /** They just said yes to its question. */
    readonly agreed?: string | null
}

/** Closer than this, a post is on its way before anybody could look at it. */
const soonMs = 10 * 60_000

const isDated = (snapshot: AssistantApprovalSnapshot) =>
    snapshot.targets.some(({ state }) => !['', 'draft', 'cancelled'].includes(state))

/** Whether the action goes under the level of the panel. */
function levelAllows(level: PageAutonomy, action: PersonAction): boolean {
    const reach = reaches[action.tool]
    if (reach === undefined || level === 'each') return false
    const leaves =
        ['publish', 'repeat', 'reply'].includes(reach) ||
        (reach === 'change' && isDated(action.snapshot))
    return !(level === 'sending' && leaves) && personAsked(action)
}

const sourceManageWriteTools: ReadonlySet<string> = new Set([
    'add_source',
    'rename_source',
    'refresh_source',
    'remove_source',
    'restore_source',
])

const settingsWriteTools: ReadonlySet<string> = new Set([
    'create_channel',
    'rename_channel',
    'archive_channel',
    'restore_channel',
    'set_channel_cadence',
    'update_project_settings',
    'add_feed',
    'remove_feed',
])

const settingsUrlTools: ReadonlySet<string> = new Set(['add_feed', 'update_project_settings'])

const settingsClassARemoveTools: ReadonlySet<string> = new Set(['archive_channel', 'remove_feed'])

function personNamedSource(said: string, snapshot: AssistantApprovalSnapshot): boolean {
    if (snapshot.url !== undefined && personGaveSourceAddress(said, snapshot.url)) return true
    const [target] = snapshot.targets
    if (target === undefined) return false
    if (parseAssistantReferences(said).some(reference => reference.id === target.id)) return true
    const title = target.title?.trim()
    if (title === undefined || title.length < 2) return false
    const words = personWords(said).toLowerCase()
    const escaped = title.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(words)
}

/** Whether the person asked for this action in their own words, about these posts. */
function personAsked(action: PersonAction): boolean {
    const { tool, said, snapshot, now } = action
    const reach = spends.has(tool) ? 'change' : reaches[tool]
    if (reach === undefined) return false
    const { asks, later } = personRequests(said)
    const proposal = action.agreed ? offeredActions(action.agreed) : null
    // A question in words the server does not know counts too, except for what cannot be taken back.
    const agreed =
        proposal !== null &&
        (proposal.offers.has(reach) ||
            (reach === 'publish' && proposal.offers.has('plan')) ||
            (['publish', 'change'].includes(reach) && proposal.offers.size === 0) ||
            (reach === 'change' &&
                !isDated(snapshot) &&
                (proposal.offers.has('publish') || proposal.offers.has('plan'))))
    const sends = asks.has('publish') || asks.has('plan')
    if (reach === 'publish') {
        if (!sends && !agreed) return false
        const at = snapshot.scheduledAt
        const atOnce = tool === 'retry_failed' || (at !== undefined && at - now < soonMs)
        // Asked for tomorrow, it does not go now.
        if (
            atOnce &&
            (agreed
                ? !proposal.offers.has('publish') || proposal.later
                : !asks.has('publish') || later)
        )
            return false
    } else if (reach === 'change') {
        // Making a draft fit is part of planning it. Another text for what has a date is not.
        if (!asks.has('change') && !agreed && !(sends && !isDated(snapshot))) return false
    } else if (!asks.has(reach) && !agreed) return false

    // What a reply answers was always written by somebody else: the request alone counts.
    if (reach === 'reply') return true
    if (sourceManageWriteTools.has(tool)) {
        if (tool === 'add_source' && snapshot.sourceProposal?.address)
            return personGaveSourceAddress(said, snapshot.sourceProposal.address)
        return !readSomething(action) || personNamedSource(said, snapshot)
    }
    if (settingsWriteTools.has(tool)) {
        if (settingsUrlTools.has(tool) && snapshot.url !== undefined)
            return personGaveSourceAddress(said, snapshot.url)
        // Once outside content is in view, settings changes wait on a card unless the person
        // typed the exact address themselves.
        return !readSomething(action)
    }
    // A page, or a quotation of one, may name other posts: only what was made here, or what the
    // person pointed at, goes on from there.
    return (
        !(readSomething(action) || (agreed && action.everReadOutside)) ||
        snapshot.targets.every(({ id }) => ours(id, action))
    )
}

const readSomething = ({ readOutside, said }: PersonAction) =>
    readOutside || /^[ \t]*>/mu.test(said)

/** The line of the page an action belongs to; null when it always asks. */
export function familyOf(
    tool: string,
    snapshot: AssistantApprovalSnapshot,
    now: number
): PermissionFamily | null {
    if (snapshot.sourceOurs !== undefined) return null
    if (spends.has(tool)) return 'spend'
    const reach = reaches[tool]
    if (reach === undefined) return null
    switch (reach) {
        case 'remove':
            return 'delete'
        case 'reply':
            return 'reply'
        case 'repeat':
            return 'plan'
        case 'change':
            // Another text for what is already planned changes what goes out.
            return isDated(snapshot) ? 'plan' : 'write'
        case 'publish':
            return tool === 'schedule_publications' &&
                snapshot.scheduledAt !== undefined &&
                snapshot.scheduledAt - now >= soonMs
                ? 'plan'
                : 'publish'
    }
}

function ours(id: string, { said, snapshot, made }: PersonAction): boolean {
    if (id === 'new' || made.includes(id)) return true
    return parseAssistantReferences(said).some(
        reference => reference.id === id || reference.id === snapshot.post?.id
    )
}

/** What was read and made in the conversation. */
export interface ConversationWork {
    /** Whether the Assistant read something from outside since the person last wrote. */
    readonly readOutside: boolean
    /** Whether it ever did in this conversation: what it read is still there. */
    readonly everReadOutside: boolean
    /** The same, told apart: which sources of a project, and whether anything else. */
    readonly outside?: OutsideReads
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
    /** Their newest words only say yes, right after its one question. */
    agreed?(): Promise<string | null>
    /** The words of theirs that the model gives as asking for this. They count only if they wrote them. */
    readonly quoted?: unknown
    /** The level of the panel, when the person wrote there. Read again at the last moment. */
    level(): Promise<PageAutonomy | null>
    /** What the person chose for this line in this project; null when they chose nothing. */
    choice(family: PermissionFamily): Promise<PermissionChoice | null>
    /** Nobody wrote the request: a scheduled run. No permission applies. */
    readonly unattended: boolean
    /** The bot started this turn on its own initiative (wake-up or watched event). */
    readonly initiative?: boolean
    /**
     * The leave was given to somebody lasting, for what they do by themselves (ADR-123): what they
     * read outside does not take back a leave the person chose. Losing something, spending and the
     * settings of a project stay out of it.
     */
    readonly standing?: boolean
    /** What the action touches, looked up only when the answer depends on it. */
    look(): Promise<ConversationWork & { readonly snapshot: AssistantApprovalSnapshot }>
    now(): number
}

export type ActionDecision =
    | {
          readonly kind: 'run'
          readonly snapshot?: AssistantApprovalSnapshot
          /** The person's own choice let it go: it is read again before the action resumes. */
          readonly permission?: PermissionFamily
      }
    | {
          readonly kind: 'ask'
          readonly snapshot: AssistantApprovalSnapshot
          /** The answer may be remembered for this line. */
          readonly remember?: PermissionFamily
          /** It has the leave, and asks only because of what was read outside. */
          readonly cautious?: true
      }

/**
 * An action in Postdot itself. Rights, keys and limits are checked elsewhere, before and after.
 *
 * What the person chose for the project comes before the level of the panel, except that asking
 * before each action always wins. Without a choice, the panel follows its level, and Studio and
 * the phone start where everybody does.
 */
export async function decideAction(facts: ActionFacts): Promise<ActionDecision> {
    const { tool, free, crossProject, said, unattended } = facts
    const level = await facts.level()
    const inPanel = level !== null
    const mayStayQuiet = !crossProject && level !== 'each'
    if (
        free &&
        mayStayQuiet &&
        !(inPanel && tool === 'submit_for_approval') &&
        (unattended || (await facts.choice('write')) !== 'ask')
    )
        return { kind: 'run' }

    const { snapshot, ...work } = await facts.look()
    // Setting "It is ours" on a source is always a one-tap card through the person's session.
    if (snapshot.sourceOurs !== undefined) return { kind: 'ask', snapshot }
    // An address the person did not write themselves (found by a bot or inside outside content)
    // is proposed on a card and never added without them, and accepting it never marks it ours.
    if (
        tool === 'add_source' &&
        snapshot.sourceProposal?.address &&
        !personGaveSourceAddress(said, snapshot.sourceProposal.address)
    ) {
        const { wantOurs: _dropped, ...proposal } = snapshot.sourceProposal
        return { kind: 'ask', snapshot: { ...snapshot, sourceProposal: proposal } }
    }
    // Same for a feed or project website address the person did not write themselves.
    if (
        settingsUrlTools.has(tool) &&
        snapshot.url !== undefined &&
        !personGaveSourceAddress(said, snapshot.url)
    ) {
        return { kind: 'ask', snapshot }
    }
    // Past the limit of a channel is for the person to agree to.
    if (!mayStayQuiet || snapshot.exceedCadence === true) return { kind: 'ask', snapshot }
    const now = facts.now()
    const reach = reaches[tool]
    const quoted =
        typeof facts.quoted === 'string' &&
        wroteWords(
            reach === 'publish' || reach === 'remove' || reach === 'reply'
                ? ownRequestWords(said)
                : personWords(said),
            facts.quoted
        ) &&
        !offeredActions(facts.quoted).forbids
            ? facts.quoted
            : null
    const agreed = inPanel ? null : ((await facts.agreed?.()) ?? quoted)
    const action: PersonAction = { tool, said, snapshot, ...work, now, agreed }
    const family = free ? 'write' : familyOf(tool, snapshot, now)
    // Both are read at the last moment: the person may have changed them.
    const levelNow = inPanel ? await facts.level() : null
    if (levelNow === 'each') return { kind: 'ask', snapshot }
    if (family === null || unattended) return { kind: 'ask', snapshot }
    const choice = await facts.choice(family)
    // A previous grant must not override a later request to review every action.
    if (!inPanel && family !== 'write' && (await facts.choice('write')) === 'ask')
        return { kind: 'ask', snapshot }
    const outside = work.everReadOutside || readSomething(action)
    // On a bot's own initiative, Class A settings changes show a card unless the person
    // explicitly gave it leave to act alone, and never run when outside content is in view.
    if (facts.initiative === true && settingsWriteTools.has(tool)) {
        if (choice === 'alone' && !outside) return { kind: 'run', snapshot, permission: family }
        return {
            kind: 'ask',
            snapshot,
            ...(outside
                ? { cautious: true as const }
                : canRemember(family)
                  ? { remember: family }
                  : {}),
        }
    }
    if (choice !== 'ask' && levelNow !== null && levelAllows(levelNow, action))
        return { kind: 'run', snapshot }
    // An address they wrote themselves is kept at once, whatever was read before: it can be undone.
    if (
        ((tool === 'add_source' && snapshot.sourceProposal?.address) ||
            (settingsUrlTools.has(tool) && snapshot.url !== undefined)) &&
        choice !== 'ask' &&
        !inPanel
    )
        return { kind: 'run', snapshot }
    // Removing a project source has a 10-minute restore window (Class A): done at once when the
    // person asks for it, unless they set write actions to ask each time. On a bot's own initiative
    // it follows the delete permission like other removals.
    if (
        tool === 'remove_source' &&
        (await facts.choice('write')) !== 'ask' &&
        personRequests(said).asks.has('remove') &&
        (!outside || personNamedSource(said, snapshot))
    )
        return { kind: 'run', snapshot }
    // Archiving a channel or removing a feed is Class A with easy undo: done at once when the
    // person asks and nothing outside is in view.
    if (
        settingsClassARemoveTools.has(tool) &&
        (await facts.choice('write')) !== 'ask' &&
        personRequests(said).asks.has('remove') &&
        !outside
    )
        return { kind: 'run', snapshot }
    // They asked for it, or said yes: a card would only ask the same thing again (ADR-123). Asking
    // before each action, which the line of what it writes tells, still wins.
    if (
        !inPanel &&
        reaches[tool] !== undefined &&
        (await facts.choice('write')) !== 'ask' &&
        personAsked(action)
    )
        return { kind: 'run', snapshot }
    if ((choice ?? (inPanel ? 'ask' : defaultPermissions[family])) === 'alone') {
        // What was read from outside may ask for things too: without a lasting leave, the words of
        // the person decide.
        if ((settingsWriteTools.has(tool) || sourceManageWriteTools.has(tool)) && outside)
            return { kind: 'ask', snapshot, cautious: true }
        const leave =
            facts.standing === true &&
            (family === 'write' ||
                (choice === 'alone' && family !== 'delete' && family !== 'spend'))
        if (!outside || leave || personAsked(action))
            return { kind: 'run', snapshot, permission: family }
        return { kind: 'ask', snapshot, cautious: true }
    }
    return { kind: 'ask', snapshot, ...(canRemember(family) ? { remember: family } : {}) }
}

/** Whether a permission that let an action go still does, when the action resumes. */
export const stillAllowed = (family: PermissionFamily, choice: PermissionChoice | null) =>
    (choice ?? defaultPermissions[family]) === 'alone'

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
