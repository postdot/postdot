import { File } from 'expo-file-system'
import { downloadAsync } from 'expo-file-system/legacy'

import {
    authHeaders,
    MobileApiError,
    parseApiError,
    UPLOAD_TIMEOUT_MS,
    withUploadTimeout,
    type MobileCredentials,
} from './api'
import type { ImageDesign } from './image-designs'
import { refusalWord } from './refusals'
import { saveFile } from './share'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** A design as a drawing, or whole with its pictures, to be opened by another installation. */
export type DesignFileKind = 'svg' | 'postdot'

export interface DesignServer {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
}

const designsUrl = (serverUrl: string, projectId: string) =>
    `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/image-designs`

const kinds = {
    svg: { path: 'picture?format=svg', mimeType: 'image/svg+xml' },
    // A type of its own would make the phone add a second extension to the name.
    postdot: { path: 'file', mimeType: 'application/octet-stream' },
} as const

/** What the server says when it refuses, which is not always JSON behind a proxy. */
function refusal(status: number, body: string): MobileApiError {
    try {
        return parseApiError(status, JSON.parse(body) as unknown)
    } catch {
        return parseApiError(status, null)
    }
}

const succeeded = (status: number) => status >= 200 && status < 300

/** Asks where to keep the file of a design. False when the person changed their mind. */
export function saveDesignFile(
    { serverUrl, credentials }: DesignServer,
    { projectId, id, name }: ImageDesign,
    kind: DesignFileKind
): Promise<boolean> {
    const { path, mimeType } = kinds[kind]
    const url = `${designsUrl(serverUrl, projectId)}/${encodeURIComponent(id)}/${path}`
    return saveFile(`${name.replaceAll(/[/\\]/gu, '-')}.${kind}`, mimeType, async file => {
        const { status } = await withUploadTimeout(
            downloadAsync(url, file.uri, { headers: authHeaders(credentials) }),
            UPLOAD_TIMEOUT_MS
        )
        // The answer is written in the file, whatever it says.
        if (!succeeded(status)) throw refusal(status, await file.text())
    })
}

/** The file the person chooses, or null when they close the picker. */
export async function pickDesignFile(): Promise<File | null> {
    // No phone knows the type of a `.postdot` file, so none can be asked for.
    const picked = await File.pickFileAsync({ mimeTypes: '*/*' })
    return picked.canceled ? null : picked.result
}

/** Adds the design of a file to the project, and its pictures to the library. */
export async function openDesignFile(
    { serverUrl, credentials }: DesignServer,
    projectId: string,
    file: File
): Promise<ImageDesign> {
    const { status, body } = await withUploadTimeout(
        file.upload(`${designsUrl(serverUrl, projectId)}/file`, {
            httpMethod: 'POST',
            headers: {
                ...authHeaders(credentials),
                'content-type': 'application/octet-stream',
            },
        }),
        UPLOAD_TIMEOUT_MS
    )
    if (!succeeded(status)) throw refusal(status, body)
    return JSON.parse(body) as ImageDesign
}

/** Why a file was not opened: most often, it is not a design. */
export const openingRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && error.code === 'image_design_invalid'
        ? studioKey('image_design_unreadable_error')
        : refusalWord(error)
