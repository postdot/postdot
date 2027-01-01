import { projectServiceNames, serviceOfSource, type ProjectServiceId } from '@postdot/core'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import { sourceRefusal, type ProjectSource } from './project-sources'
import { queryCache, queryKeys } from './query-cache'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

/** What is connected to a project to be read there (ADR-124, ADR-125), as Studio shows it. */
export const serviceNames = projectServiceNames
export type ServiceId = ProjectServiceId

export interface ServiceConnection {
    readonly id: string
    readonly service: string
    readonly connectedBy: string
    readonly account: string | null
    readonly state: string
    readonly expiresAt: number | null
}
export interface ProjectServices {
    readonly deviceAvailable: boolean
    readonly slack?: { readonly createUrl: string }
    readonly connections: readonly ServiceConnection[]
}
export interface DeviceCode {
    readonly flowId: string
    readonly userCode: string
    readonly verificationUri: string
    readonly expiresAt: number
    readonly nextPollAt: number
}
/** Something a connection may read: a repository by its name, a page by its identifier. */
export interface Readable {
    readonly id: string
    readonly name: string
    readonly address: string
    readonly private?: boolean
    /** It holds no text. */
    readonly unreadable?: boolean
    /** Known before reading to be over the size limit, with its size in bytes. */
    readonly tooLarge?: boolean
    readonly size?: number | null
    /** Chosen earlier, but missing or no longer shared: shown so its absence is said. */
    gone?: boolean
}

const at = (projectId: string, path = '') =>
    `/api/projects/${encodeURIComponent(projectId)}/services${path}`
const read = (connection: SharedConnection, path: string) =>
    sharedJson(connection, path, { method: 'GET' })
const write = (connection: SharedConnection, path: string, body?: unknown) =>
    sharedJson(connection, path, {
        method: body === undefined ? 'DELETE' : 'POST',
        withOrigin: true,
        ...(body === undefined ? {} : { body }),
    })
const again = (connectionId: string | undefined) => ({
    shareWithProject: true,
    ...(connectionId === undefined ? {} : { connectionId }),
})

export const readServices = (connection: SharedConnection, projectId: string) =>
    read(connection, at(projectId)) as Promise<ProjectServices>

export async function connectWithKey(
    connection: SharedConnection,
    projectId: string,
    service: ServiceId,
    token: string,
    connectionId?: string
): Promise<void> {
    await write(connection, at(projectId, `/${service}/token`), { ...again(connectionId), token })
}

export const startDevice = (
    connection: SharedConnection,
    projectId: string,
    connectionId?: string
) => write(connection, at(projectId, '/github/device'), again(connectionId)) as Promise<DeviceCode>

export const pollDevice = (
    connection: SharedConnection,
    projectId: string,
    flowId: string,
    cancel = false
) =>
    write(connection, at(projectId, `/github/device/${encodeURIComponent(flowId)}`), {
        cancel,
    }) as Promise<{ readonly state: string; readonly nextPollAt?: number }>

export const repositoryAddress = (name: string) => `https://github.com/${name}`

const readableBase = (projectId: string, held: ServiceConnection) =>
    at(projectId, `/${held.service}/${encodeURIComponent(held.id)}`)

/** One page of the Notion pages with these words; a cursor continues where the provider allows. */
export async function findNotionPage(
    connection: SharedConnection,
    projectId: string,
    held: ServiceConnection,
    words: string,
    cursor?: string
): Promise<{ readonly items: readonly Readable[]; readonly nextCursor: string | null }> {
    if (words === '') return { items: [], nextCursor: null }
    const answer = (await read(
        connection,
        `${readableBase(projectId, held)}/pages?query=${encodeURIComponent(words)}` +
            (cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`)
    )) as {
        readonly pages: readonly { id: string; title: string; address: string }[]
        readonly nextCursor: string | null
    }
    return {
        items: answer.pages.map(({ id, title, address }) => ({ id, name: title, address })),
        nextCursor: answer.nextCursor,
    }
}

/** One page of the repositories a GitHub connection opens; pages are asked as they are needed. */
export async function findGithubPage(
    connection: SharedConnection,
    projectId: string,
    held: ServiceConnection,
    page: number
): Promise<{ readonly items: readonly Readable[]; readonly nextPage: number | null }> {
    const answer = (await read(
        connection,
        `${readableBase(projectId, held)}/repositories?page=${page}`
    )) as {
        readonly repositories: readonly { readonly name: string; readonly private: boolean }[]
        readonly nextPage: number | null
    }
    return {
        // A private one is what a key was made for.
        items: answer.repositories
            .map(({ name, private: closed }) => ({
                id: name,
                name,
                address: repositoryAddress(name),
                private: closed,
            }))
            .sort((a, b) => Number(b.private === true) - Number(a.private === true)),
        nextPage: answer.nextPage,
    }
}

/** The files chosen at Google, including the ones that are no longer there. */
export async function findDriveFiles(
    connection: SharedConnection,
    projectId: string,
    held: ServiceConnection
): Promise<readonly Readable[]> {
    const { files } = (await read(connection, `${readableBase(projectId, held)}/files`)) as {
        readonly files: readonly {
            readonly id: string
            readonly title: string | null
            readonly address: string | null
            readonly size?: number | null
            readonly problem: string | null
        }[]
    }
    return files.map(({ id, title, address, size, problem }) =>
        title === null || address === null
            ? { id, name: '', address: '', unreadable: true, gone: true }
            : {
                  id,
                  name: title,
                  address,
                  unreadable: problem !== null,
                  tooLarge: problem === 'too_large',
                  size: size ?? null,
              }
    )
}

/** One page of the channels the bot was invited to; a cursor continues. */
export async function findSlackPage(
    connection: SharedConnection,
    projectId: string,
    held: ServiceConnection,
    cursor?: string
): Promise<{ readonly items: readonly Readable[]; readonly nextCursor: string | null }> {
    const answer = (await read(
        connection,
        `${readableBase(projectId, held)}/channels` +
            (cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`)
    )) as {
        readonly channels: readonly { id: string; name: string; private: boolean }[]
        readonly nextCursor: string | null
    }
    return {
        items: answer.channels.map(({ id, name, private: closed }) => ({
            id,
            name: '#' + name,
            address: `https://app.slack.com/client/${id}`,
            private: closed,
        })),
        nextCursor: answer.nextCursor,
    }
}

/** Adds it to what the project reads; the same one that failed as public gives its place. */
export async function addReadable(
    connection: SharedConnection,
    projectId: string,
    held: Pick<ServiceConnection, 'id' | 'service'>,
    id: string,
    before?: Pick<ProjectSource, 'id'>
): Promise<void> {
    try {
        if (before !== undefined)
            await write(
                connection,
                `/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(before.id)}`
            )
        await write(
            connection,
            at(projectId, `/${held.service}/${encodeURIComponent(held.id)}/sources`),
            held.service === 'notion'
                ? { pageId: id }
                : held.service === 'google-drive'
                  ? { fileId: id }
                  : held.service === 'slack'
                    ? { channelId: id }
                    : { repository: id }
        )
    } finally {
        queryCache.invalidate(queryKeys.projectSources(projectId))
    }
}

export async function disconnect(
    connection: SharedConnection,
    projectId: string,
    held: ServiceConnection
): Promise<void> {
    await write(connection, at(projectId, `/${held.service}/${encodeURIComponent(held.id)}`))
    queryCache.invalidate(queryKeys.projectSources(projectId))
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    invalid_token: studioKey('service_error_key_message'),
    excess_permissions: studioKey('service_error_rights_message'),
    unavailable: studioKey('service_error_unreachable_message'),
    reconnect: studioKey('service_expired_label'),
}
export function serviceRefusal(service: ServiceId, error: unknown, say: Say): string {
    const code = error instanceof MobileApiError ? error.code : ''
    if (service === 'github' && code === 'not_found') return say('github_not_shared_message')
    if (service === 'google-drive' && code === 'forbidden') return say('drive_other_person_message')
    const key = refusals[code]
    return key === undefined
        ? say(sourceRefusal(error))
        : say(key, { service: serviceNames[service] })
}

/** What a source waits for: a service to connect, or whose access ended. */
export function needsService({
    kind,
    address,
    state,
    problem,
    connectionId,
}: ProjectSource): { readonly service: ServiceId; readonly expired: boolean } | null {
    if (state !== 'failed') return null
    if (connectionId != null)
        return problem === 'refused'
            ? { service: serviceOfSource({ kind, address }), expired: true }
            : null
    return problem === 'repository_missing' && address?.startsWith('https://github.com/') === true
        ? { service: 'github', expired: false }
        : null
}
