/** What a bot is made of when it is created, wherever it is proposed (ADR-118). */

/** The faces every client draws. */
export const botFaces = ['moss', 'sky', 'berry', 'sun', 'plum', 'ink'] as const
export type BotFace = (typeof botFaces)[number]
/** What a face is drawn with, in a square of 64. */
export interface BotFaceLook {
    readonly color: string
    readonly shape: string
    /** Where the left and the right eye begin, and their top: each is 5 wide and 9 high. */
    readonly eyes: readonly [left: number, right: number, top: number]
    readonly eye: string
    /** On a dark page, for the face that would not show there. */
    readonly dark?: { readonly color: string; readonly eye: string }
}

export const botFaceLooks: Readonly<Record<BotFace, BotFaceLook>> = {
    moss: {
        color: '#2f6b4f',
        shape: 'M32 5C46 5 58 16 58 31c0 16-11 28-26 28S6 48 6 33C6 17 17 5 32 5Z',
        eyes: [22, 37, 26],
        eye: '#ffffff',
    },
    sky: {
        color: '#2952cc',
        shape: 'M14 8h36a8 8 0 0 1 8 8v24L42 57H14a8 8 0 0 1-8-8V16a8 8 0 0 1 8-8Z',
        eyes: [21, 36, 25],
        eye: '#ffffff',
    },
    berry: {
        color: '#b8315f',
        shape: 'M32 4c9 13 24 20 24 34 0 12-10 21-24 21S8 50 8 38C8 24 23 17 32 4Z',
        eyes: [22, 37, 33],
        eye: '#ffffff',
    },
    sun: {
        color: '#e8c93a',
        shape: 'M6 32a26 26 0 0 1 52 0v18a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8Z',
        eyes: [22, 37, 28],
        eye: '#1c1c1c',
    },
    plum: {
        color: '#6b4bc4',
        shape: 'M22 7h20l15 15v20L42 57H22L7 42V22Z',
        eyes: [22, 37, 26],
        eye: '#ffffff',
    },
    ink: {
        color: '#1c1c1c',
        shape: 'M8 30C8 14 20 6 34 6s24 10 24 24c0 6-3 9-3 14 0 9-8 14-21 14C17 58 8 47 8 30Z',
        eyes: [24, 39, 25],
        eye: '#ffffff',
        dark: { color: '#f4f4f4', eye: '#1c1c1c' },
    },
}
export const isBotFace = (value: unknown): value is BotFace => botFaces.some(face => face === value)

/** How much a bot proposes by itself: how often, never what it may do (ADR-120). */
export const botInitiatives = ['little', 'some', 'lot'] as const
export type BotInitiative = (typeof botInitiatives)[number]
export const isBotInitiative = (value: unknown): value is BotInitiative =>
    botInitiatives.some(level => level === value)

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
