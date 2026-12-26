import type { PostdotClient } from '@postdot/client'
import { projectArchiveImportErrorKind } from '@postdot/core/project-archive-rules'
import { File } from 'expo-file-system'

import { authHeaders, parseApiError, type MobileCredentials } from './api'
import { refusalWord } from './refusals'
import { read, routesOf, type Call } from './routes'
import { saveFile } from './share'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** One archive somebody asked for. The server keeps it for a while once it is ready. */
export interface ProjectExport {
    readonly id: string
    readonly status: string
    /** Only while it is ready and not expired. */
    readonly downloadUrl: string | null
}

export interface ImportedProject {
    readonly projectId: string
    readonly counts: Readonly<Record<string, number>>
    readonly skipped: readonly string[]
}

interface Routes {
    projects(at: { readonly projectId: string }): {
        readonly exports: {
            readonly get: Call<{ readonly exports: readonly ProjectExport[] }>
            readonly post: Call<ProjectExport>
        }
    }
}

export interface Server {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
}

const exportsOf = (client: PostdotClient, projectId: string) =>
    routesOf<Routes>(client).projects({ projectId }).exports

/** The last archive that was asked for. */
export async function readLastArchive(client: PostdotClient, projectId: string) {
    return read(await exportsOf(client, projectId).get()).exports[0] ?? null
}

export const isPreparing = (archive: ProjectExport | null | undefined): boolean =>
    archive?.status === 'queued' || archive?.status === 'running'

export async function askArchive(client: PostdotClient, projectId: string) {
    return read(await exportsOf(client, projectId).post())
}

const addressOf = ({ serverUrl }: Server, path: string) =>
    `${serverUrl.replace(/\/+$/u, '')}${path}`

/** Brings a ready archive to the phone, then asks where to keep it. False when it was not kept. */
export const saveArchive = (server: Server, projectId: string, path: string): Promise<boolean> =>
    saveFile(`postdot-${projectId}.zip`, 'application/zip', async file => {
        await File.downloadFileAsync(addressOf(server, path), file, {
            headers: authHeaders(server.credentials),
        })
    })

/** Null when the picker was closed. */
export async function pickArchive(): Promise<File | null> {
    const picked = await File.pickFileAsync({ mimeTypes: ['application/zip', '*/*'] })
    return picked.canceled ? null : picked.result
}

/** Makes a new project of an archive. The file is sent as it is read, however long it is. */
export async function importArchive(
    server: Server,
    file: File,
    workspaceId: string | null
): Promise<ImportedProject> {
    const query = workspaceId === null ? '' : `?workspaceId=${encodeURIComponent(workspaceId)}`
    const { status, body } = await file.upload(addressOf(server, `/api/exports/import${query}`), {
        httpMethod: 'POST',
        headers: { ...authHeaders(server.credentials), 'content-type': 'application/zip' },
    })
    let answer: unknown = null
    try {
        answer = JSON.parse(body)
    } catch {
        // Something between the phone and the server answered in its place.
    }
    if (status !== 201 || answer === null) throw parseApiError(status, answer)
    return answer as ImportedProject
}

const refusals = {
    too_large: studioKey('project_archive_too_large_message'),
    too_many_files: studioKey('project_archive_too_many_files_message'),
    not_archive: studioKey('project_archive_not_archive_message'),
    newer_version: studioKey('project_archive_newer_message'),
    damaged: studioKey('project_archive_damaged_message'),
    empty: studioKey('project_archive_empty_message'),
    forbidden: studioKey('project_archive_forbidden_message'),
} as const

/** Why an archive was not taken. */
export function archiveRefusal(error: unknown): StudioMessageKey {
    const kind = projectArchiveImportErrorKind(error)
    return kind === 'failed' ? refusalWord(error) : refusals[kind]
}
