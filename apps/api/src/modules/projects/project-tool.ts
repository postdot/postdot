import { readSourceAddress, unsupportedSocialSource } from '@postdot/core'
import type { AssistantApprovalSnapshot } from '@postdot/core'

import {
    AssistantToolError,
    encode,
    isRecord,
    newOrganizerTarget,
    ok,
    organizerTarget,
    records,
    requiredText,
    studioProjectPath,
    type AssistantApi,
    type AssistantToolSpec,
    type Json,
    type Project,
} from '../assistant/tool-support'

/**
 * Opens a project for another activity of the person, from a conversation. People who do not know
 * Postdot bring everything to one place: this is how the Assistant and the bots keep apart what
 * speaks to different readers. It is always a card.
 */

export const createProjectToolName = 'create_project'

const nameMax = 120
const addressesMax = 5

function wanted(input: Json): { readonly name: string; readonly addresses: readonly string[] } {
    const name = requiredText(input.name, 'a project name').trim().replace(/\s+/gu, ' ')
    if (name.length > nameMax) throw new AssistantToolError('Give the project a shorter name.')
    const given = Array.isArray(input.sources) ? input.sources.slice(0, addressesMax) : []
    const addresses = given.map(value => {
        const found = typeof value === 'string' ? readSourceAddress(value) : null
        if (found === null) throw new AssistantToolError(`${String(value)} is not a web address.`)
        if (found.kind === 'repository') return found.address
        const social = unsupportedSocialSource(found.host)
        if (social !== null)
            throw new AssistantToolError(
                `Postdot cannot read ${social} as a source yet. Propose the project without it.`
            )
        return found.page ?? found.site
    })
    return { name, addresses: [...new Set(addresses)] }
}

export async function captureProjectSnapshot(
    input: Json,
    api: AssistantApi,
    project: Project
): Promise<AssistantApprovalSnapshot> {
    const { name, addresses } = wanted(input)
    const listed = records((await ok(api, 'GET', '/api/projects')).projects)
    if (listed.some(item => String(item.name).toLowerCase() === name.toLowerCase()))
        throw new AssistantToolError(`There is already a project named ${name}. Work there.`)
    // Theirs, and not one of the bot: the card opens it to the bot instead of making a second one.
    const [theirs] = records(
        (await ok(api, 'GET', `/api/projects?named=${encode(name)}`)).projects
    ).filter(item => String(item.name).toLowerCase() === name.toLowerCase())
    if (theirs !== undefined)
        return {
            project,
            targets: [
                organizerTarget({
                    id: requiredText(theirs.id, 'a project id'),
                    name: String(theirs.name),
                    revision: null,
                    updatedAt: null,
                    detail: 'project',
                }),
            ],
        }
    return { project, targets: [newOrganizerTarget(name)], summaryLines: addresses }
}

export interface CreatedProjectResult {
    readonly text: string
    readonly createdProjectId: string
}

export const isCreatedProject = (value: unknown): value is CreatedProjectResult =>
    isRecord(value) && typeof value.text === 'string' && typeof value.createdProjectId === 'string'

export const createProjectTool: AssistantToolSpec<CreatedProjectResult> = {
    name: createProjectToolName,
    description:
        'Open a new Postdot project for another activity of theirs. A project has its own channels, posts, sources and voice, so one activity with its own readers means one project. Call it as soon as they speak of another activity to communicate on, or bring something that belongs to another one: they need not know that projects exist. When they name a project that is not among yours, call it with that name too: if it exists, the card lets you work there instead of making another, so never say that it does not exist. A card shows it, and it is done when they accept. One call for each project.',
    parameters: {
        type: 'object',
        properties: {
            project: { type: 'string', description: 'Leave it out.' },
            name: { type: 'string', minLength: 1, maxLength: nameMax },
            sources: {
                type: 'array',
                items: { type: 'string' },
                maxItems: addressesMax,
                description:
                    'Addresses they gave which are about this activity: its site, its repository.',
            },
        },
        required: ['name'],
        additionalProperties: false,
    },
    approval: true,
    write: true,
    async run(input, api, snapshot) {
        const { name, addresses } = wanted(input)
        const [target] = snapshot?.targets ?? []
        if (target !== undefined && target.id !== 'new')
            return {
                createdProjectId: target.id,
                text: `${target.title} (id ${target.id}) existed already: you work there too from now on. Go on there with what they asked.`,
            }
        const { project } = await ok(api, 'POST', '/api/projects', {
            name,
            ...(snapshot === undefined ? {} : { timeZone: snapshot.project.timeZone }),
        })
        const id = isRecord(project) ? requiredText(project.id, 'a project id') : ''
        const missed: string[] = []
        for (const address of addresses) {
            const answer = await api.call('POST', `/api/projects/${encode(id)}/sources`, {
                address,
            })
            if (answer.status >= 300) missed.push(address)
        }
        const kept = addresses.filter(address => !missed.includes(address))
        return {
            createdProjectId: id,
            text: `Created the project ${name} (id ${id}).${kept.length === 0 ? '' : ` Its sources: ${kept.join(', ')}.`}${
                missed.length === 0 ? '' : ` Could not add ${missed.join(', ')}.`
            } It has no channel yet: they connect one on its page. | ${studioProjectPath(id)}`,
        }
    },
}
