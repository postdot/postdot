/** What a bot is made of when it is created, wherever it is proposed (ADR-118). */

/** The faces every client draws. */
export const botFaces = ['moss', 'sky', 'berry', 'sun', 'plum', 'ink'] as const
export type BotFace = (typeof botFaces)[number]
export const isBotFace = (value: unknown): value is BotFace => botFaces.some(face => face === value)

/** The most bots one person may have, unless an administrator chose another number. */
export const botsPerPersonDefault = 5
/** The furthest an administrator may go. */
export const botsPerPersonMost = 50
export const botNameMax = 60
/** One sentence. */
export const botPurposeMax = 200

/** What a proposed bot may do alone: never more than the drafts nobody sees. */
export type ProposedBotLevel = 'each' | 'essential'

export interface BotChoice {
    readonly name: string
    readonly face: string
    /** What it takes care of; empty when it carries the whole communication. */
    readonly purpose: string
    readonly projects: 'all' | readonly string[]
    readonly level: ProposedBotLevel
}

/** A bot on its card. Everything can be changed there, within what its author may give. */
export interface BotProposal extends BotChoice {
    /** The bot that proposes it; null when the Assistant does. */
    readonly by: string | null
    readonly within: {
        readonly projects: readonly { readonly id: string; readonly name: string }[]
        /** Every project of the person, those to come included. */
        readonly all: boolean
        readonly level: ProposedBotLevel
    }
}
