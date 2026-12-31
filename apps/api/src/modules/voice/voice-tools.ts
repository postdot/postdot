import { postVersionsMax, postVersionsMin, type AssistantBlock } from '@postdot/core'

import {
    AssistantToolError,
    display,
    encode,
    ok,
    projectParameter,
    records,
    requiredText,
    resolveProject,
    type AssistantToolSpec,
    type DisplayResult,
} from '../assistant/tool-support'

/** The hands of the bots and of the Assistant on versions, and on how a project speaks (ADR-121). */

export const proposeVersionsToolName = 'propose_versions'
export const takeVersionToolName = 'take_version'
export const keepLanguageToolName = 'keep_language'
export const proposeVoiceToolName = 'propose_voice'
/** They answer somebody who is there. */
export const voiceToolNames: ReadonlySet<string> = new Set([
    proposeVersionsToolName,
    takeVersionToolName,
    keepLanguageToolName,
    proposeVoiceToolName,
])

const others = {
    type: 'array',
    maxItems: 20,
    description: 'Only for the channels that need another text than text.',
    items: {
        type: 'object',
        properties: { channel: { type: 'string' }, text: { type: 'string', maxLength: 20_000 } },
        required: ['channel', 'text'],
        additionalProperties: false,
    },
}
const versionsBlock = (projectId: string, value: Record<string, unknown>): AssistantBlock => ({
    kind: 'versions',
    projectId,
    versionsId: String(value.id),
})

export const voiceTools: readonly AssistantToolSpec<DisplayResult>[] = [
    {
        name: proposeVersionsToolName,
        description: `Show versions of one post, for one choice: when they ask for several, or while nothing says how the project speaks. Three, unless they give a number (${postVersionsMin} to ${postVersionsMax}). Not one text said three ways: each gives the news and one other fact of theirs, and leaves the rest to the others: all the facts in every version make one text. For example, one gives the news alone; one jokes with a straight face, the project laughing at itself, never at its customers; one is built on a single detail they gave, a number, a person or what happened. Another first sentence, another length, another ending each time. No slogan, no opening question, no emoji. Nothing is planned and no draft is made until they take one.`,
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                subject: {
                    type: 'string',
                    maxLength: 120,
                    description: 'What the post is about, in a few words of their language.',
                },
                channels: { type: 'array', items: { type: 'string' }, minItems: 1 },
                news: {
                    type: 'string',
                    description:
                        'What all versions share, in one short sentence of their words: what is new, and the day, place and price a reader needs. A number, a reason, a condition, an apology or a person is not in it: each goes to one version.',
                },
                versions: {
                    type: 'array',
                    minItems: postVersionsMin,
                    maxItems: postVersionsMax,
                    items: {
                        type: 'object',
                        properties: {
                            tells: {
                                type: 'string',
                                description:
                                    'The one other fact this version tells and no other does, copied from their words. Empty for the version that gives the news alone.',
                            },
                            name: {
                                type: 'string',
                                maxLength: 40,
                                description:
                                    'Its way of speaking and not its subject, in one or two everyday words of the language they write to you in: the word there for sober, straight-faced, story. Never an English word to somebody who writes in French. The same way keeps the same name from one post to the next.',
                            },
                            text: {
                                type: 'string',
                                maxLength: 20_000,
                                description:
                                    'The post: news and tells and no other fact, in one to three short sentences. Whoever reads only this version knows the news. A gesture, place, moment, reason, feeling or promise they did not write is a mistake, in a story and in a joke too.',
                            },
                            others,
                        },
                        required: ['tells', 'name', 'text'],
                        additionalProperties: false,
                    },
                },
                time: {
                    type: 'string',
                    description:
                        'YYYY-MM-DD HH:MM when they said when. Leave it out for the next good time.',
                },
                media: { type: 'array', items: { type: 'string' }, maxItems: 20 },
                mediaDescriptions: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'What each picture shows, in the same order.',
                },
                publication: {
                    type: 'string',
                    description: 'The draft these are other versions of, when there is one.',
                },
            },
            required: ['project', 'subject', 'channels', 'news', 'versions'],
            additionalProperties: false,
        },
        async run({ project: wanted, versions, news: _news, ...input }, api) {
            const project = await resolveProject(api, wanted)
            const made = await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/post-versions`,
                {
                    ...input,
                    // The facts only help to write it.
                    versions: records(versions).map(({ tells: _facts, ...version }) => version),
                }
            )
            return display(
                `They see the versions (id ${String(made.id)}) with a button to take one. Say in one short sentence that they can take one or tell you what to change. Never repeat a text, and do not write another post for this.`,
                versionsBlock(project.id, made)
            )
        },
    },
    {
        name: takeVersionToolName,
        description:
            'When they choose among versions with words: “the second but shorter”, “mix 1 and 3”, “none”. The post appears, ready to be planned by them.',
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                id: { type: 'string', description: 'The id of the versions.' },
                versions: {
                    type: 'array',
                    items: { type: 'integer', minimum: 1 },
                    maxItems: postVersionsMax,
                    description: 'The numbers they named; empty for none.',
                },
                text: {
                    type: 'string',
                    maxLength: 20_000,
                    description:
                        'The finished text when they want it changed or mixed; otherwise leave it out.',
                },
                others,
            },
            required: ['project', 'id', 'versions'],
            additionalProperties: false,
        },
        async run({ project: wanted, id, versions, text, others: apart }, api) {
            const project = await resolveProject(api, wanted)
            const base = `/api/projects/${encode(project.id)}/post-versions/${encode(requiredText(id, 'the id of the versions'))}`
            if (!Array.isArray(versions)) throw new AssistantToolError('Name the versions.')
            if (versions.length === 0) {
                const left = await ok(api, 'POST', `${base}/leave`, {})
                return display(
                    'None was taken. They now have three buttons under your message: the tone, what it tells, the length. Ask in one short question what is wrong. Do not write other versions before they answer.',
                    versionsBlock(project.id, left)
                )
            }
            const taken = await ok(api, 'POST', `${base}/take`, {
                versions,
                ...(typeof text === 'string' && text.trim() !== '' ? { text } : {}),
                ...(Array.isArray(apart) && apart.length > 0 ? { others: apart } : {}),
            })
            return display(
                'Taken. They see the post with its time and the button to plan it: it is NOT planned. Do not call schedule_publications for it. Say in a few words what you did, without repeating the text.',
                versionsBlock(project.id, taken)
            )
        },
    },
    {
        name: keepLanguageToolName,
        description:
            'When they say in which language posts are written (“in English, please”): keeps it for the project from now on, at once. Then write or rewrite the post in that language. Never for the language they talk to you in.',
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                statement: {
                    type: 'string',
                    maxLength: 300,
                    description:
                        'The rule in one sentence, in the language they talk to you in: “The posts are in English.”',
                },
                basis: {
                    type: 'string',
                    description: 'Their own words that ask for it, copied exactly.',
                },
                channels: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Only when they named channels.',
                },
            },
            required: ['project', 'statement', 'basis'],
            additionalProperties: false,
        },
        grounded: input => input.basis,
        async run({ project: wanted, ...input }, api) {
            const project = await resolveProject(api, wanted)
            const note = await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/voice/language`,
                input
            )
            return display(
                'Kept for the next posts, and they see it with a way to keep it to this post only. Say nothing about it.',
                { kind: 'voice-note', projectId: project.id, noteId: String(note.id) }
            )
        },
    },
    {
        name: proposeVoiceToolName,
        description:
            'Once they took the same way for three posts: propose one sentence that says how the project speaks, from what those posts have in common. They keep it, change it or say no. Again with new words when they correct it by talking.',
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                statement: {
                    type: 'string',
                    maxLength: 300,
                    description:
                        'One plain sentence, in the language they talk to you in, that another writer could follow.',
                },
            },
            required: ['project', 'statement'],
            additionalProperties: false,
        },
        async run({ project: wanted, statement }, api) {
            const project = await resolveProject(api, wanted)
            const note = await ok(api, 'POST', `/api/projects/${encode(project.id)}/voice`, {
                statement,
            })
            return display(
                'They see the sentence with three answers. In one short sentence, say what you noticed. It is kept only if they accept.',
                { kind: 'voice-note', projectId: project.id, noteId: String(note.id) }
            )
        },
    },
]
