import type { AssistantApprovalSnapshot } from '@postdot/core'
import type { PermissionFamily } from '@postdot/core/assistant-permissions'

import type { ConversationWork } from './action-decision'
import type { AssistantApi, AssistantProject } from './tool-support'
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
    offers(tool: string): boolean
    section(name: CompanionSection): Promise<string>
    /** The API of the person, closed to everything but the projects of the dot. */
    within(api: AssistantApi): AssistantApi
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
    /** Told once an action that changes something is done. */
    did(
        call: CompanionCall,
        snapshot: AssistantApprovalSnapshot | undefined,
        result: string
    ): Promise<void>
}

export interface CompanionHost {
    /** The dot this transcript belongs to; null when it belongs to the Assistant. */
    of(userId: string, conversationId: string): Promise<Companion | null>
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
    readonly usage: AssistantTokenCounts & { readonly cachedTokens: number }
    /** How much the last request held: the transcript is renewed before it grows too large. */
    readonly contextTokens: number
}

export const companionTurnMarker = (turnId: string) => `[Turn ${turnId}`
