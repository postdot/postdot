import {
    botFaces,
    botNameMax,
    botPurposeMax,
    isBotFace,
    type AssistantApprovalSnapshot,
    type BotChoice,
    type BotProposal,
    type ProposedBotLevel,
} from '@postdot/core'
import type { DotRecord } from '@postdot/db'

import { personWords } from '../assistant/person-request'
import { AssistantToolError, isRecord, type AssistantToolSpec } from '../assistant/tool-support'
import { DotError } from './memory'
import { namesSomebody, plain } from './text'

/**
 * A bot proposed in a conversation, by the Assistant or by another bot. It gives an access, so it is
 * always a card, whatever its author may do alone. The card opens with what was proposed and lets
 * the person change everything, within what the author itself has.
 */

// Only the person's own words can offer a wider choice on a creation card.
/* cspell:disable */
export function asksForFreedom(said: string): boolean {
    const words = personWords(said)
    return (
        !/[?？؟]|\b(?:not|never|pas|nicht)\b/iu.test(words) &&
        /without (?:ever )?asking|don[’']t ask me|(?:act|work)(?:s)? alone|do (?:it all|everything) (?:on your own|yourself)|full autonomy|sans (?:me )?demander|agir seul|agis seul|(?:tout|toute) seule?|débrouille-toi|arrête de (?:me )?demander|(?:plus besoin de|sans) mon accord|sin preguntar|no me preguntes|ohne (?:nachzufragen|rückfrage)|senza chiedere|sem perguntar|zonder te vragen|bez pytania|без спроса|не спрашивая|tanpa bertanya|sormadan|không cần hỏi|確認せず|聞かず|无需询问|不用问|묻지 않고|ไม่ต้องถาม|बिना पूछे|(?:دون|بدون) (?:سؤالي|أن تسألني|ان تسألني)|بدون پرسیدن|پوچھے بغیر/iu.test(
            words
        )
    )
}
/* cspell:enable */

export const createBotToolName = 'create_bot'

export const createBotTool: AssistantToolSpec = {
    name: createBotToolName,
    description:
        'Propose a new bot: a companion with a name and a face that stays for months, in one conversation of its own, watches what it takes care of and writes first. Use it when they ask for one, or for somebody who takes care of something lasting. A card shows it and lets them change everything; it is created when they accept, never before. One proposal at a time.',
    parameters: {
        type: 'object',
        properties: {
            name: {
                type: 'string',
                maxLength: botNameMax,
                description:
                    'A short first name, theirs when they gave one, else one you find. Never the name of somebody who comments or of the team, nor of another bot.',
            },
            purpose: {
                type: 'string',
                maxLength: botPurposeMax,
                description:
                    'What it takes care of, in a few words that go on from “It takes care of”, in their language: “the comments under our posts”. Leave it out when it carries the whole communication.',
            },
            projects: {
                type: 'array',
                items: { type: 'string' },
                description: 'Project names or ids, when they said which.',
            },
            level: {
                type: 'string',
                enum: ['each', 'essential', 'alone'],
                description: 'Only when requested. Alone can publish even after reading outside.',
            },
            asks_first: {
                type: 'boolean',
                description: 'True when they want it to ask even before it writes a draft.',
            },
        },
        required: ['name'],
        additionalProperties: false,
    },
    approval: true,
    write: true,
    async run() {
        throw new AssistantToolError('A bot cannot be created in this conversation.')
    },
}

/** Who proposes the bot, and what it may give. */
export interface BotAuthor {
    /** The name of a bot; null for the Assistant. */
    readonly name: string | null
    readonly projects: ReadonlyMap<string, string>
    readonly allProjects: boolean
    /** Whether it may write drafts alone in this project. */
    readonly writesAlone: (projectId: string) => Promise<boolean>
    /** Names and handles of the people who appear in its projects. */
    readonly people: () => Promise<readonly string[]>
}

/** First names to offer when one cannot be taken. */
const freeNames = ['Lou', 'Mina', 'Sol', 'Leo', 'Alma', 'Jo', 'Pim', 'Zoé', 'Tao', 'Iris']

export async function proposeBot(
    args: Readonly<Record<string, unknown>>,
    author: BotAuthor,
    existing: readonly Pick<DotRecord, 'name' | 'face'>[],
    timeZone: string,
    /** The most bots one person may have here. */
    most: number,
    said: string
): Promise<AssistantApprovalSnapshot> {
    if (existing.length >= most)
        throw new AssistantToolError(
            `They already have ${existing.length} bots, and one person may have ${most}: ${existing.map(({ name }) => plain(name)).join(', ')}. Tell them plainly: one must be removed first, on its page.`
        )
    const open = [...author.projects]
    if (open.length === 0) throw new AssistantToolError('There is no project to give it yet.')
    const name = plain(String(args.name ?? '')).slice(0, botNameMax)
    if (name === '') throw new AssistantToolError('Give it a name.')
    if (existing.some(item => item.name.toLowerCase() === name.toLowerCase()))
        throw new AssistantToolError(`They already have a bot named ${name}. Find another name.`)
    const people = await author.people()
    if (namesSomebody(name, people)) {
        const free = freeNames.filter(
            item =>
                !namesSomebody(item, people) &&
                existing.every(bot => bot.name.toLowerCase() !== item.toLowerCase())
        )
        throw new AssistantToolError(
            `${name} is somebody's name here, and the two would be taken for each other. Choose another one${free.length === 0 ? '' : `, such as ${free.slice(0, 3).join(', ')}`}. If they chose it themselves, say that they can still write it on the card.`
        )
    }
    const wanted = Array.isArray(args.projects) ? args.projects.map(String) : []
    const chosen = wanted.map(item => {
        const text = item.trim().toLowerCase()
        const found = open.find(([id, title]) => id === item || title.toLowerCase() === text)
        if (found === undefined)
            throw new AssistantToolError(
                `No project ${item}. Yours: ${open.map(([, title]) => title).join(', ')}.`
            )
        return found[0]
    })
    let level: ProposedBotLevel = 'essential'
    for (const [id] of open) if (!(await author.writesAlone(id))) level = 'each'
    const start = level === 'essential' && asksForFreedom(said) ? 'alone' : level
    // They may choose more on the card, which only they can accept.
    if (level === 'essential') level = 'alone'
    const proposal: BotProposal = {
        by: author.name,
        name,
        face:
            botFaces.find(face => existing.every(item => item.face !== face)) ??
            botFaces[existing.length % botFaces.length]!,
        purpose: plain(String(args.purpose ?? ''))
            .slice(0, botPurposeMax)
            .replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase()),
        projects: chosen.length > 0 ? [...new Set(chosen)] : author.allProjects ? 'all' : ids(open),
        level: args.asks_first === true || args.level === 'each' ? 'each' : start,
        within: {
            projects: open.map(([id, title]) => ({ id, name: title })),
            all: author.allProjects,
            level,
        },
    }
    const [first] = chosen.length > 0 ? chosen : ids(open)
    return {
        project: { id: first!, name: author.projects.get(first!)!, timeZone },
        targets: [],
        bot: proposal,
        // What a client that cannot draw the card shows of it.
        summaryLines: [
            proposal.name,
            ...(proposal.purpose === '' ? [] : [proposal.purpose]),
            ...(proposal.projects === 'all'
                ? []
                : [proposal.projects.map(id => author.projects.get(id)!).join(', ')]),
        ],
    }
}

const ids = (open: readonly (readonly [string, string])[]) => open.map(([id]) => id)

/** What the person sends back with the card, checked for its shape alone. */
export function readBotChoice(value: unknown): BotChoice | undefined {
    if (!isRecord(value)) return undefined
    const { name, face, purpose, projects, level } = value
    return typeof name === 'string' &&
        name.length <= botNameMax &&
        isBotFace(face) &&
        typeof purpose === 'string' &&
        purpose.length <= botPurposeMax &&
        (projects === 'all' ||
            (Array.isArray(projects) &&
                projects.length > 0 &&
                projects.length <= 200 &&
                projects.every(id => typeof id === 'string' && id.length <= 100))) &&
        (level === 'each' || level === 'essential' || level === 'alone')
        ? { name, face, purpose, projects: projects as 'all' | string[], level }
        : undefined
}

/** The bot as it will be: the card, with the changes of the person, held to what the author has. */
export function acceptedBot(
    snapshot: AssistantApprovalSnapshot,
    choice: BotChoice | undefined
): BotChoice {
    const { bot } = snapshot
    if (bot === undefined) throw new DotError('dot_card', 'This card no longer waits.')
    const wanted = choice ?? bot
    if (wanted.level === 'alone' && bot.within.level !== 'alone')
        throw new DotError('dot_card', 'This level was not offered.')
    const allowed = new Set(bot.within.projects.map(({ id }) => id))
    if (wanted.projects === 'all' ? !bot.within.all : wanted.projects.some(id => !allowed.has(id)))
        throw new DotError('dot_project', 'This project is not open to who proposes this bot.')
    return {
        ...wanted,
        purpose: plain(wanted.purpose),
        level: bot.within.level === 'each' ? 'each' : wanted.level,
    }
}
