import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { api } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { seedComposer } from '@/lib/incoming-share'
import { offerPageTools, textInput, type PageTool } from '@/lib/page-tools'

const TEXT_LIMIT = 20_000
const POSTS_LIMIT = 50

const pages = {
    overview: '/dashboard/projects/$projectId/overview',
    calendar: '/dashboard/projects/$projectId/calendar',
    posts: '/dashboard/projects/$projectId/queue',
    ideas: '/dashboard/projects/$projectId/ideas',
    inbox: '/dashboard/projects/$projectId/inbox',
    channels: '/dashboard/projects/$projectId/channels',
    media: '/dashboard/projects/$projectId/media',
    performance: '/dashboard/projects/$projectId/performance',
} as const
type PageName = keyof typeof pages

const none = { type: 'object', properties: {}, additionalProperties: false }

/**
 * What an agent of the browser can do in Studio, as the person who is signed in and in front of
 * them. It reads, moves around and prepares; scheduling and publishing stay with the person, so
 * none of these tools does either. The descriptions are for a model and stay in English.
 */
export default function StudioPageTools({ projectId }: { readonly projectId: string | null }) {
    const navigate = useNavigate()
    const { projects } = useDashboardGlobal()
    const now = useRef({ navigate, projectId, projects })
    now.current = { navigate, projectId, projects }

    useEffect(() => {
        const controller = new AbortController()
        const project = () => {
            const { projectId: id, projects: all } = now.current
            const found = all.find(each => each.id === id)
            if (found === undefined)
                throw new Error('No project is open. Ask the person to open one in Studio.')
            return found
        }
        const tools: readonly PageTool[] = [
            {
                name: 'postdot_context',
                title: 'What is open in Postdot',
                description:
                    'Says which Postdot project is open, its time zone, and its channels. Postdot is where this person writes and schedules posts for social networks. Call it first.',
                input: none,
                effect: 'none',
                run: async () => {
                    const { id, name, timeZone } = project()
                    const { channels } = await api.listChannels(id)
                    return {
                        project: { name, timeZone },
                        page: window.location.pathname,
                        channels: channels
                            .filter(({ state }) => state === 'active')
                            .map(channel => ({ id: channel.id, name: channel.name })),
                    }
                },
            },
            {
                name: 'postdot_search',
                title: 'Search Postdot',
                description:
                    'Finds posts, media, channels and people of the open project by their words.',
                input: {
                    type: 'object',
                    properties: { query: { type: 'string', minLength: 2, maxLength: 200 } },
                    required: ['query'],
                    additionalProperties: false,
                },
                effect: 'none',
                quotesOthers: true,
                run: async input => await api.search(textInput(input, 'query', 200), project().id),
            },
            {
                name: 'postdot_list_posts',
                title: 'List posts',
                description:
                    'Lists posts of the open project, one line per channel, with their state and time (ISO 8601).',
                input: {
                    type: 'object',
                    properties: {
                        state: {
                            type: 'string',
                            enum: ['draft', 'planned', 'scheduled', 'published', 'failed'],
                        },
                    },
                    additionalProperties: false,
                },
                effect: 'none',
                quotesOthers: true,
                run: async input => {
                    const states = ['draft', 'planned', 'scheduled', 'published', 'failed'] as const
                    const state = states.find(each => each === input.state)
                    if (input.state !== undefined && state === undefined)
                        throw new Error(`"state" must be one of ${states.join(', ')}.`)
                    const { publications } = await api.listPublications(project().id, {
                        limit: POSTS_LIMIT,
                        includeSummary: false,
                        ...(state === undefined ? {} : { state }),
                    })
                    const iso = (at: number | null) =>
                        at === null ? null : new Date(at).toISOString()
                    return {
                        posts: publications.map(each => ({
                            postId: each.postId,
                            title: each.postTitle,
                            channel: each.channelName,
                            state: each.state,
                            scheduledAt: iso(each.scheduledAt),
                            publishedAt: iso(each.publishedAt),
                        })),
                    }
                },
            },
            {
                name: 'postdot_open_page',
                title: 'Open a page of Postdot',
                description: 'Shows the person another page of the open project.',
                input: {
                    type: 'object',
                    properties: { page: { type: 'string', enum: Object.keys(pages) } },
                    required: ['page'],
                    additionalProperties: false,
                },
                effect: 'none',
                run: async input => {
                    const page = textInput(input, 'page', 40)
                    if (!Object.hasOwn(pages, page))
                        throw new Error(`"page" must be one of ${Object.keys(pages).join(', ')}.`)
                    await now.current.navigate({
                        to: pages[page as PageName],
                        params: { projectId: project().id },
                    })
                    return { opened: page }
                },
            },
            {
                name: 'postdot_write_post',
                title: 'Put a text in a new post',
                description:
                    'Opens the new-post page with this text, after anything already written there. The person chooses the channels and the time, and schedules or publishes it themselves. This tool cannot.',
                input: {
                    type: 'object',
                    properties: { text: { type: 'string', maxLength: TEXT_LIMIT } },
                    required: ['text'],
                    additionalProperties: false,
                },
                effect: 'modifies',
                run: async input => {
                    const text = textInput(input, 'text', TEXT_LIMIT)
                    const { id } = project()
                    seedComposer({ projectId: id, sharedAt: 0, text, media: [] })
                    await now.current.navigate({
                        to: '/dashboard/projects/$projectId/publications/new',
                        params: { projectId: id },
                    })
                    return {
                        done: 'The text is in the new-post page, in front of the person. Nothing is scheduled or published.',
                    }
                },
            },
            {
                name: 'postdot_save_idea',
                title: 'Save an idea',
                description:
                    'Keeps a text in the ideas of the open project, for later. It has no channel and no date, and is not published.',
                input: {
                    type: 'object',
                    properties: { text: { type: 'string', maxLength: TEXT_LIMIT } },
                    required: ['text'],
                    additionalProperties: false,
                },
                effect: 'modifies',
                run: async input => {
                    const text = textInput(input, 'text', TEXT_LIMIT)
                    const { post } = await api.createIdea(project().id, {
                        sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                    })
                    return { ideaId: post.id }
                },
            },
        ]
        offerPageTools(tools, controller.signal)
        return () => controller.abort()
    }, [])
    return null
}
