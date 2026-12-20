import { useEffect, useState } from 'react'

/**
 * The Composer ↔ Assistant bridge: one module-level registration for the Post Composer
 * mounted in Studio, so Assistant surfaces can tell whether an apply is possible and the
 * composer can receive assistant text through its own editing actions.
 *
 * The bridge is proposal-only in both directions. Continuing into the Assistant only
 * prefills a fresh project-scoped draft (nothing is sent); applying only edits the
 * composer body through the composer's own `editScopeText` path (nothing publishes).
 * Registration is unlocked-only: a locked, read-only or hidden editor never registers,
 * so apply actions simply stay hidden there.
 */

export interface ComposerBridgeComposer {
    readonly projectId: string
    /** False while the editor cannot accept text (locked, read-only, saving, hidden). */
    readonly unlocked: boolean
    /** The body text the composer currently shows for its active scope. */
    getBody: () => string
    /** Replace the active scope body through the composer's own editing actions. */
    applyBody: (text: string) => void
}

interface BridgeState {
    readonly registration: ComposerBridgeComposer | null
}

let state: BridgeState = { registration: null }
const listeners = new Set<() => void>()

function emit(next: BridgeState) {
    state = next
    for (const listener of listeners) listener()
}

/**
 * Register the mounted composer. A later registration replaces an earlier one (only one
 * composer is mounted at a time); the returned unregister clears the registration only
 * when it is still the current one, so a replaced composer never drops its successor.
 */
export function registerComposerBridgeComposer(composer: ComposerBridgeComposer): () => void {
    emit({ registration: composer })
    return () => {
        if (state.registration === composer) emit({ registration: null })
    }
}

export function getComposerBridgeRegistration(): ComposerBridgeComposer | null {
    return state.registration
}

export function subscribeComposerBridge(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** The current registration, re-rendering when the composer registers or unregisters. */
export function useComposerBridgeRegistration(): ComposerBridgeComposer | null {
    const [registration, setRegistration] = useState(getComposerBridgeRegistration)
    useEffect(
        () => subscribeComposerBridge(() => setRegistration(getComposerBridgeRegistration())),
        []
    )
    return registration
}

/**
 * Whether applying needs a confirmation first: the composer already holds body text the
 * apply would replace. An empty composer takes the text directly.
 */
export function composerBridgeNeedsConfirmation(currentBody: string): boolean {
    return currentBody.trim().length > 0
}

/**
 * Apply assistant text to the registered composer body. Refuses (returns false) when no
 * composer is mounted, it is locked, or it belongs to another project than the one the
 * text was written for. On success the text lands through the composer's own editing
 * actions only; publishing stays a separate, explicit step in the composer.
 */
export function applyComposerBridgeText(input: {
    readonly text: string
    readonly projectId?: string | null
}): boolean {
    const registration = state.registration
    if (registration === null || !registration.unlocked) return false
    if (input.text.trim() === '') return false
    if (
        input.projectId !== undefined &&
        input.projectId !== null &&
        input.projectId !== registration.projectId
    )
        return false
    registration.applyBody(input.text)
    return true
}

/**
 * The text an "Apply to composer" action would insert from an assistant message: the
 * first fenced block when the draft is presented as one, otherwise the message text
 * trimmed. Empty messages yield no candidate, so no button is offered for them.
 */
export function composerBridgeCandidateText(markdown: string): string {
    const fenced = markdown.match(/```[^\n]*\n([\s\S]*?)```/)
    if (fenced !== null && fenced[1] !== undefined) return fenced[1].trim()
    return markdown.trim()
}

export interface ComposerHandoffPromptInput {
    /** Localized opening line, already naming the selected channels when there are any. */
    readonly intro: string
    readonly titleLabel?: string
    readonly title?: string
    readonly draftLabel?: string
    readonly body?: string
    readonly proposalLabel?: string
    readonly proposalText?: string
}

/**
 * The structured starting prompt a composer hands to the Assistant: the intro, then the
 * title, the current draft and any writing-help suggestion the person chose to carry
 * over. Sections with no text are omitted, so the prefill never contains empty headings.
 * The result only prefills the Assistant input; the person reviews and sends it.
 */
export function buildComposerAssistantHandoffPrompt(input: ComposerHandoffPromptInput): string {
    const sections = [input.intro.trim()]
    const labelled = (label: string | undefined, value: string | undefined) => {
        if (value === undefined || value.trim() === '') return
        sections.push(label ? `${label}:\n${value.trim()}` : value.trim())
    }
    labelled(input.titleLabel, input.title)
    labelled(input.draftLabel, input.body)
    labelled(input.proposalLabel, input.proposalText)
    return sections.filter(section => section !== '').join('\n\n')
}
