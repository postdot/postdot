import { methodLineMax, methodLinesMax, methodNameMax, type AssistantBlock } from '@postdot/core'

import {
    AssistantToolError,
    display,
    encode,
    isRecord,
    ok,
    projectParameter,
    requiredText,
    resolveProject,
    type AssistantToolSpec,
    type DisplayResult,
} from '../assistant/tool-support'

/** The hands of the bots and of the Assistant on the methods of a project (ADR-122). */

export const useMethodToolName = 'use_method'
export const readAccountsToolName = 'read_accounts'
export const proposeMethodToolName = 'propose_method'
/** They answer somebody who is there. */
export const methodToolNames: ReadonlySet<string> = new Set([
    useMethodToolName,
    readAccountsToolName,
    proposeMethodToolName,
])

const methodBlock = (projectId: string, value: Record<string, unknown>): AssistantBlock => ({
    kind: 'method',
    projectId,
    methodId: String(value.id),
})
const text = (description: string, maxLength = 400) => ({ type: 'string', maxLength, description })
const pathOf = (projectId: string) => `/api/projects/${encode(projectId)}/methods`

export const methodTools: readonly AssistantToolSpec<DisplayResult | string>[] = [
    {
        name: useMethodToolName,
        description:
            'Before a post that a method serves. One the project uses: you get its lines, then you write the post. One it does not know yet: Postdot writes the same post without and with it, from their facts alone, and they choose; never write that post yourself before.',
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                method: { type: 'string', description: 'Its id, or its key such as developers.' },
                requested: {
                    type: 'boolean',
                    description: 'Only true when they explicitly ask to try a method again.',
                },
                subject: text('What the post is about, in a few words of their language.', 120),
                language: text(
                    'Output language they requested for this post, even when different from the guidelines.',
                    100
                ),
                length: text('Length they requested for this post.', 100),
                facts: {
                    type: 'array',
                    items: { type: 'string', maxLength: 1_000 },
                    maxItems: 12,
                    description:
                        'What they told you about this post, copied in their own words, one fact each. Nothing about the method, no advice, nothing of yours.',
                },
                channel: { type: 'string', description: 'The channel, when they named one.' },
                time: {
                    type: 'string',
                    description: 'YYYY-MM-DD HH:MM when they said when. Otherwise leave it out.',
                },
            },
            required: ['project', 'method', 'subject', 'facts'],
            additionalProperties: false,
        },
        async run({ project: wanted, language, ...input }, api) {
            const project = await resolveProject(api, wanted)
            const used = await api.call(
                'GET',
                `${pathOf(project.id)}/${encode(requiredText(input.method, 'the method'))}/text`
            )
            if (used.status === 200 && isRecord(used.body))
                return `${String(used.body.text)}\nThe guidelines win over it. Write the post this way now, and do not mention the method.`
            if (!Array.isArray(input.facts) || input.facts.length === 0)
                throw new AssistantToolError(
                    'the project does not use this method, and it is for them to choose. Write the post without it.'
                )
            const locale = await api.readingLanguage?.()
            const made = await ok(
                api,
                'POST',
                `${pathOf(project.id)}/try${locale ? `?language=${encode(locale)}` : ''}`,
                { ...input, postLanguage: language }
            )
            return display(
                'They see both posts, and two buttons: keep the method or not. In one short sentence, say why this method may suit them. Never repeat a text, write no other post, and do not say that one is better.',
                methodBlock(project.id, made)
            )
        },
    },
    {
        name: readAccountsToolName,
        description:
            'Read how accounts they admire communicate, or what worked for the project itself (ours), to make a method of it with propose_method. Reads what is public: accounts of the networks that allow it, the feed of a site, the releases of a GitHub repository. Give an address or a handle; a bare name returns the accounts that carry it. For any other network, pass three or four posts they paste.',
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                accounts: {
                    type: 'array',
                    items: { type: 'string', maxLength: 300 },
                    maxItems: 3,
                    description: 'Addresses, handles or names, as they wrote them.',
                },
                ours: { type: 'boolean', description: 'True to read the posts of the project.' },
                pasted: {
                    type: 'object',
                    description: 'Posts they pasted, as they are.',
                    properties: {
                        name: text('Whose posts these are.', 80),
                        posts: { type: 'array', items: { type: 'string' }, maxItems: 40 },
                    },
                    required: ['name', 'posts'],
                    additionalProperties: false,
                },
            },
            required: ['project'],
            additionalProperties: false,
        },
        async run({ project: wanted, ...input }, api) {
            const project = await resolveProject(api, wanted)
            const { text } = await ok(api, 'POST', `${pathOf(project.id)}/readings`, input)
            return String(text)
        },
    },
    {
        name: proposeMethodToolName,
        description: `Propose a method made for the project: from accounts you read, from its own posts, or from what they told you. They see a portrait of each account, then the method, and keep it, correct it or not. With id, changes the one that waits, when they correct it by talking.`,
        approval: false,
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                name: text(
                    'Two to four everyday words of their language that say the way of doing. Never the name of an account.',
                    methodNameMax
                ),
                serves: text('When it serves, in one short sentence.', 200),
                lines: {
                    type: 'array',
                    items: { type: 'string', maxLength: methodLineMax },
                    minItems: 3,
                    maxItems: methodLinesMax,
                    description:
                        'About six orders to whoever writes the posts, in their language: how to open, what one post holds, how to sound, what to show, which wordings to avoid. Never ask for an information (a date, a price, a number): say what to do with what one has. Never a sentence of theirs.',
                },
                accounts: {
                    type: 'array',
                    maxItems: 3,
                    description:
                        'One entry for each reading you rest on, never mixed; empty only when the method comes from their words alone. In plain words, in their language, without figures: Postdot shows those itself.',
                    items: {
                        type: 'object',
                        properties: {
                            reading: { type: 'string', description: 'The id of the reading.' },
                            does: text(
                                'Their strategy, in one or two sentences: what they talk about, to whom, in which order.'
                            ),
                            sounds: text('How they speak, in one sentence somebody would say.'),
                            never: text(
                                'What one never sees in their posts, in one sentence about them.'
                            ),
                            moments: {
                                type: 'array',
                                maxItems: 3,
                                description: 'Two or three posts that show it.',
                                items: {
                                    type: 'object',
                                    properties: {
                                        post: {
                                            type: 'integer',
                                            description: 'Its number in the reading.',
                                        },
                                        shows: text('What it shows, in one short sentence.', 200),
                                    },
                                    required: ['post', 'shows'],
                                    additionalProperties: false,
                                },
                            },
                            unsure: text(
                                'Only with few posts: what they do not allow to say. Otherwise empty.'
                            ),
                        },
                        required: ['reading', 'does', 'sounds', 'never', 'moments'],
                        additionalProperties: false,
                    },
                },
                id: { type: 'string', description: 'The method that waits, to change its words.' },
            },
            required: ['project', 'name', 'serves', 'lines', 'accounts'],
            additionalProperties: false,
        },
        async run({ project: wanted, ...input }, api) {
            const project = await resolveProject(api, wanted)
            const made = await ok(api, 'POST', `${pathOf(project.id)}/propose`, input)
            return display(
                `They see each account, then the method (id ${String(made.id)}) with three answers. In one or two short sentences: what struck you, on which network you read it and since when it is silent there if it is, and their rhythm as it is, offering to hold it with them. Being few or alone is no reason for less: you are there to help, and they decide. Repeat no line of the method. It is used only once they keep it.`,
                methodBlock(project.id, made)
            )
        },
    },
]
