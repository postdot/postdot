import type {
    AssistantApprovalSnapshot,
    AssistantBlock,
    AssistantBrowserSubmitSnapshot,
    BotChoice,
    SourceRead,
} from '@postdot/core'
import type { PermissionFamily } from '@postdot/core/assistant-permissions'

import type { ConversationWork } from './action-decision'
import type {
    AssistantApi,
    AssistantProject,
    AssistantToolSpec,
    ConnectionLinkToolMetadata,
    SourceToolMetadata,
} from './tool-support'
import type { AssistantTokenCounts } from './usage'

/**
 * What the runtime asks of a conversation that belongs to a dot and not to the Assistant (ADR-118).
 * The engine, the tools and the model access are the same; who it is, what it may open and what
 * waits for the person are the dot's. The dots module implements this; the runtime knows no more.
 */

export interface CompanionCall {
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
}

export interface CompanionTool {
    readonly name: string
    readonly description: string
    readonly parameters: Record<string, unknown>
    run(args: Record<string, unknown>, callId: string): Promise<string>
}

/** The parts of the prompt, in the order providers can cache them. */
export const companionSections = ['stable', 'earlier', 'known'] as const
export type CompanionSection = (typeof companionSections)[number]

export type CompanionDecision =
    /** It goes now, held to what was looked at when there is a snapshot. */
    | {
          readonly kind: 'run'
          readonly projectId?: string
          /** What it goes with, when the words were cleaned on the way. */
          readonly arguments?: Readonly<Record<string, unknown>>
          readonly snapshot?: AssistantApprovalSnapshot
          readonly permission?: PermissionFamily
      }
    /** Something else than the action answers the model: a card that waits, for one. */
    | { readonly kind: 'answer'; readonly text: string }
    | { readonly kind: 'refuse'; readonly why: string }

export interface Companion {
    readonly connectionId: string
    readonly model: string
    readonly reasoningLevel: string | null
    readonly tools: readonly CompanionTool[]
    /** Tools like those of the Assistant that only a dot has. */
    readonly specs: readonly AssistantToolSpec<unknown>[]
    /** The browser session of this dot, in whichever project it works. */
    readonly session: string
    offers(tool: string): boolean
    section(name: CompanionSection): Promise<string>
    /** The API of the person, closed to everything but the projects of the dot. */
    within(api: AssistantApi): AssistantApi
    /** Live ids of the projects open to this dot. */
    openProjects(): Promise<readonly string[]>
    /** Asked before each tool. */
    before(
        call: CompanionCall,
        tool: { readonly write: boolean; readonly approval: boolean },
        api: AssistantApi,
        look: {
            work(): Promise<ConversationWork>
            capture(
                project: AssistantProject,
                args: Readonly<Record<string, unknown>>
            ): Promise<AssistantApprovalSnapshot>
        }
    ): Promise<CompanionDecision>
    /** Asked when an action on a page would send something: it always takes a card. */
    onPage(
        call: CompanionCall,
        project: AssistantProject,
        submit: AssistantBrowserSubmitSnapshot
    ): Promise<CompanionDecision>
    /** What the person wrote in the conversation it still has in view. */
    said(): Promise<string>
    /** Told where its browser is at work, before each action there. */
    browsing(project: AssistantProject, action: string): Promise<void>
    /** Told what a search or a reading showed of the sources of a project, before the model reads it. */
    sourcesRead(reads: readonly SourceRead[]): Promise<void>
    /** Told which pages of the web were opened, before the model reads them. */
    pagesRead(pages: readonly { readonly url: string; readonly title: string }[]): Promise<void>
    /** Told once an action that changes or shows something is done. May return a follow-up note for the model. */
    did(
        call: CompanionCall,
        snapshot: AssistantApprovalSnapshot | undefined,
        result: string,
        block?: AssistantBlock,
        source?: SourceToolMetadata,
        connectionLink?: ConnectionLinkToolMetadata
    ): Promise<string | void>
}

/** What an accepted card did. */
export interface CompanionOutcome {
    readonly text: string
    readonly block?: AssistantBlock
    readonly source?: SourceToolMetadata
    readonly connectionLink?: ConnectionLinkToolMetadata
    readonly createdProjectId?: string
}

export interface CompanionHost {
    /** The dot this transcript belongs to; null when it belongs to the Assistant. */
    of(userId: string, conversationId: string): Promise<Companion | null>
    /** The card of a bot the Assistant proposes, checked; what cannot be done is thrown. */
    propose(
        userId: string,
        args: Readonly<Record<string, unknown>>,
        said: string
    ): Promise<AssistantApprovalSnapshot>
    /** Creates the bot of a card the person accepted, with what they changed on it. */
    create(
        userId: string,
        snapshot: AssistantApprovalSnapshot,
        choice: BotChoice | undefined,
        /** The words of the person that called for it. */
        said: string
    ): Promise<{ readonly id: string; readonly name: string; readonly face: string }>
}

export interface CompanionTurnInput {
    readonly userId: string
    readonly conversationId: string
    readonly turnId: string
    /** Written only when the turn did not start yet: a restart goes on with what was sent. */
    readonly text: string
    /** What the person wrote in it: only the pictures they point at are shown to the model. */
    readonly said: string
    /** The person is there: their budget counts it as a chat, and their key is made when missing. */
    readonly attended: boolean
}

export interface CompanionTurnResult {
    readonly status: 'done' | 'unanswered'
    readonly reason: string | null
    /** The last thing the model wrote. */
    readonly text: string
    /** What it had written of the answer that was stopped; empty when nothing was. */
    readonly cut: string
    readonly usage: AssistantTokenCounts & { readonly cachedTokens: number }
    /** How much the last request held: the transcript is renewed before it grows too large. */
    readonly contextTokens: number
}

export const companionTurnMarker = (turnId: string) => `[Turn ${turnId}`
