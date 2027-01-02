// cspell:words slackpost
import {
    isProjectServiceId,
    looksLikeAssistantMemoryCredential,
    projectServiceNames,
    readSourceAddress,
    type ProjectServiceId,
} from '@postdot/core'

import { platformLabel } from '../../providers/diagnostic-hosts'
import { networkExamples } from '../../providers/network-words'
import {
    AssistantToolError,
    display,
    encode,
    isRecord,
    ok,
    projectParameter,
    records,
    resolveProject,
    type AssistantToolSpec,
} from '../assistant/tool-support'
import { listProjectSources } from '../sources/source-manage-tools'
import {
    builtInProviderIds,
    findChannelByState,
    listAllChannels,
    resolveNetworkProfile,
} from './settings-tools'

/**
 * Connecting by talking. The tool draws a card and changes nothing: the person types their key
 * there, and it goes to the route that keeps it. The conversation never holds it.
 */
export const askConnectionToolName = 'ask_connection'

/** "Google Drive", "google_drive" and "google-drive" are the same to whoever asks. */
const serviceOf = (wanted: string): ProjectServiceId | undefined => {
    const word = wanted
        .trim()
        .toLowerCase()
        .replaceAll(/[\s_]+/gu, '-')
    return isProjectServiceId(word) ? word : undefined
}

/** A repository as it is named everywhere: owner/name. */
function repositoryName(value: unknown): string | undefined {
    if (typeof value !== 'string' || value.trim() === '') return undefined
    const text = value.trim()
    const parsed = readSourceAddress(
        /^[\w.-]+\/[\w.-]+$/u.test(text) ? `https://github.com/${text}` : text
    )
    if (parsed?.kind !== 'repository' || !parsed.address.startsWith('https://github.com/'))
        throw new AssistantToolError('Give the repository as owner/name, or its GitHub address.')
    return parsed.address.slice('https://github.com/'.length)
}

const shown = (what: string) =>
    `The person sees a card to connect ${what}, with what to do step by step. They type any key or password there: it goes straight to Postdot and you never see it. Never ask for one in a message, and do not repeat the steps. Once it is connected you are told, and you go on.`

export const askConnectionTool: AssistantToolSpec<unknown> = {
    name: askConnectionToolName,
    description:
        'Show a card where they connect GitHub, Notion, Slack, Google Drive or a posting account, and type the key there. Use it when they want to connect, or a private thing must be read.',
    parameters: {
        type: 'object',
        properties: {
            project: projectParameter,
            what: {
                type: 'string',
                maxLength: 60,
                description: `github, notion, google-drive, slack to read, slackpost to publish, or the network (${networkExamples}, etc.).`,
            },
            repository: {
                type: 'string',
                description: 'GitHub only: owner/name or its address.',
            },
            channel: {
                type: 'string',
                description: 'Network only: the channel, when it exists already.',
            },
            account: {
                type: 'string',
                maxLength: 253,
                description:
                    'Network only: the handle or the address of their server or site, when they said it. It is filled in for them. Never a key.',
            },
            another: {
                type: 'boolean',
                description: 'Network only: true to add one more account of a connected network.',
            },
        },
        required: ['project', 'what'],
        additionalProperties: false,
    },
    approval: false,
    async run(input, api) {
        const project = await resolveProject(api, input.project)
        const card = { kind: 'connect', projectId: project.id, projectName: project.name } as const
        const wanted = String(input.what)
        const service = serviceOf(wanted)
        if (service !== undefined) {
            const { sources, canManage } = await listProjectSources(api, project)
            if (!canManage)
                throw new AssistantToolError(
                    `Only an editor of ${project.name} can connect ${projectServiceNames[service]}.`
                )
            const about = service === 'github' ? repositoryName(input.repository) : undefined
            const known = sources.find(
                ({ address }) =>
                    about !== undefined &&
                    address?.toLowerCase() === `https://github.com/${about}`.toLowerCase()
            )
            if (known !== undefined && known.state !== 'failed')
                return `${about} is already among the sources of ${project.name} (id ${known.id}, ${known.state}). Nothing to connect.`
            return display(
                `${shown(about === undefined ? projectServiceNames[service] : `GitHub and read ${about}`)}${service === 'slack' ? ' They invite the app to channels in Slack and choose which ones to share.' : service === 'google-drive' ? ' They choose the files at Google, then add them on this same card. Say that in a few words, and never that you will look for them.' : about === undefined ? ` You do not know which ${service === 'github' ? 'repository' : 'page'} it is: they choose it on this same card once connected. Say that in a few words, and never that you will look for it.` : ''}`,
                {
                    ...card,
                    what: service === 'slack' ? 'slack-read' : service,
                    ...(about === undefined ? {} : { about }),
                    askedAt: Date.now(),
                }
            )
        }
        const channels = (await listAllChannels(api, project)).filter(
            ({ state }) => state === 'active'
        )
        const named =
            typeof input.channel === 'string' && input.channel.trim() !== ''
                ? findChannelByState(channels, input.channel)
                : undefined
        const network =
            named?.executionMode === 'automatic' && named.providerId !== null
                ? named.providerId
                : resolveNetworkProfile(
                      wanted.trim().toLowerCase() === 'slackpost' ? 'slack' : wanted,
                      named?.profileId
                  )
        if (!builtInProviderIds.has(network))
            throw new AssistantToolError(
                `Say what to connect: github, notion, google-drive, slack to read, slackpost to publish, or a network such as ${networkExamples}.`
            )
        const label = platformLabel(network) ?? network
        const there = channels.filter(
            channel => channel.executionMode === 'automatic' && channel.providerId === network
        )
        // A channel that is there may have lost its account: then it is connected again.
        const { connections } = await ok(
            api,
            'GET',
            `/api/projects/${encode(project.id)}/publishers`
        )
        const connected = new Set(
            records(connections)
                .filter(({ state }) => state === 'active')
                .map(({ channelId }) => String(channelId))
        )
        const wantedThere = named?.executionMode === 'automatic' ? [named] : there
        const open = wantedThere.find(({ id }) => !connected.has(id))
        const done = wantedThere.find(({ id }) => connected.has(id))
        if (open === undefined && done !== undefined && input.another !== true)
            return `"${done.name}" (${label}, id ${done.id}) is already connected. For one more account, call again with another: true.`
        const { presets } = await ok(api, 'GET', '/api/channel-profile-presets')
        const form = records(presets).find(({ id }) => id === network)?.connection
        if (!isRecord(form))
            return `Postdot publishes to ${label} by hand only: no account is connected. Offer a manual channel with create_channel.`
        if (form.ready !== true)
            return `${label} is not set up on this installation yet, so nobody can connect it. An administrator does it once in Studio: /dashboard/settings/provider-applications. Say so, and offer a manual channel meanwhile.`
        const account = typeof input.account === 'string' ? input.account.trim() : ''
        return display(shown(`their ${label} account`), {
            ...card,
            what: network,
            ...(open === undefined ? {} : { channelId: open.id }),
            ...(account === '' || looksLikeAssistantMemoryCredential(account) ? {} : { account }),
            askedAt: Date.now(),
        })
    },
}
