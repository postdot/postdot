/**
 * Pure guards for composer writing help: when an adapt proposal may be offered or run,
 * and when accepting one channel version must be refused. The composer snapshots the text
 * of the origin scope and of every adapt target when the request is made; accepting then
 * rechecks each target against its own snapshot, so a channel edited, customized, removed
 * or locked in the meantime refuses instead of being overwritten.
 */

export interface ComposerAssistSelectionRange {
    readonly start: number
    readonly end: number
}

/** Whether a range selects text: an absent or collapsed range rewrites the whole field. */
export function hasComposerAssistSelection(
    selection: ComposerAssistSelectionRange | undefined | null
): boolean {
    return selection !== undefined && selection !== null && selection.end > selection.start
}

/**
 * Adapt writes one version per channel body, derived from the whole body text. It is
 * never offered for a title (accepting would write the adapted title into channel
 * bodies), never for a selection (the versions would adapt only the selected slice),
 * and never without at least one real channel target to adapt to.
 */
export function composerAssistAdaptAvailable(input: {
    readonly field: 'title' | 'body'
    readonly selection: ComposerAssistSelectionRange | undefined | null
    readonly channelCount: number
}): boolean {
    return (
        input.field === 'body' &&
        !hasComposerAssistSelection(input.selection) &&
        input.channelCount > 0
    )
}

/**
 * Whether the server revisions behind an existing post moved since a proposal was asked
 * for. The snapshot is the key the page derives from the post source revision and each
 * channel draft revision; a text comparison alone cannot see a server refresh that
 * landed on another channel (or refreshed this one) while the proposal was in flight.
 * Without a snapshot (a new post carries no server revisions) the text guard decides.
 */
export function composerAssistRevisionMoved(
    snapshotKey: string | undefined,
    currentKey: string | undefined
): boolean {
    return snapshotKey !== undefined && snapshotKey !== currentKey
}

/**
 * Whether accepting one adapt version must be refused. Any doubt refuses: the target was
 * not in the request snapshot, is gone or not writable (missing or locked) now, its
 * effective text moved since the snapshot, or it already held its own words at request
 * time (its snapshot differs from the text the versions were adapted from, so the
 * proposal diff never showed what accepting would replace).
 */
/**
 * Whether accepting an inline (thread reply / first-comment) proposal must be refused:
 * the field changed since the proposal was asked for, the proposal no longer matches
 * the snapshot it was asked from, writing help was opted out of in the meantime, or the
 * field is not writable now. Any doubt refuses, like the composer's own accept.
 */
export function composerAssistInlineAcceptRefused(input: {
    /** The field text at request time. */
    readonly snapshotText: string
    /** The field text now. */
    readonly currentText: string
    /** The text the proposal replaces, from the proposal itself. */
    readonly proposalOriginalText: string
    /** Writing help was turned off for this person since the request. */
    readonly optedOut: boolean
    /** The field exists and can be edited now. */
    readonly writable: boolean
}): boolean {
    if (!input.writable || input.optedOut) return true
    if (input.currentText !== input.snapshotText) return true
    return input.proposalOriginalText !== input.snapshotText
}

export function composerAssistTargetAcceptRefused(input: {
    /** The target effective text at request time; undefined when not snapshotted. */
    readonly snapshotText: string | undefined
    /** The target effective text now; undefined when the target no longer exists. */
    readonly currentText: string | undefined
    /** The target exists and is not locked. */
    readonly writable: boolean
    /** The text the versions were adapted from (the proposal origin text). */
    readonly originText: string
}): boolean {
    if (!input.writable) return true
    if (input.snapshotText === undefined || input.currentText === undefined) return true
    if (input.currentText !== input.snapshotText) return true
    return input.snapshotText !== input.originText
}
