import type { PostdotClient } from '@postdot/client'
import { File, FileMode } from 'expo-file-system'
import { fetch as expoFetch } from 'expo/fetch'

import { authHeaders, MobileApiError, parseApiError, type MobileCredentials } from './api'
import { askDownload, beginUpload, cancelUpload } from './backups'
import { saveFile } from './share'

interface Server {
    readonly client: PostdotClient
    readonly serverUrl: string
    readonly credentials: MobileCredentials
}

const addressOf = ({ serverUrl }: Server, path: string) =>
    `${serverUrl.replace(/\/+$/u, '')}${path}`

/** Brings a backup to the phone, then asks where to keep it. False when it was not kept. */
export async function downloadBackup(
    server: Server,
    name: string,
    password: string
): Promise<boolean> {
    const url = await askDownload(server.client, name, password)
    return saveFile(name, 'application/x-tar', async file => {
        await File.downloadFileAsync(addressOf(server, url), file, {
            headers: authHeaders(server.credentials),
        })
    })
}

/** Reads where a restore is. Null when nobody answers, which is expected while it runs. */
export async function askRestore(server: Server) {
    try {
        const response = await expoFetch(addressOf(server, '/api/settings/backups'), {
            headers: authHeaders(server.credentials),
            signal: AbortSignal.timeout(10_000),
        })
        return { status: response.status, body: await response.json().catch(() => null) }
    } catch {
        return null
    }
}

export interface PickedBackup {
    readonly file: File
    readonly size: number
}

export async function pickBackup(): Promise<PickedBackup | null> {
    // Few phones know what a tar is: the server says whether the file is a backup.
    const picked = await File.pickFileAsync({ mimeTypes: ['*/*'] })
    return picked.canceled ? null : { file: picked.result, size: picked.result.size }
}

/**
 * Sends a file piece by piece, and again the piece whose answer was lost. Gives the name it has
 * in the list of backups.
 */
export async function uploadBackup(
    server: Server,
    { file, size }: PickedBackup,
    onProgress: (sentBytes: number) => void,
    signal: AbortSignal
): Promise<string> {
    const { id, chunkBytes } = await beginUpload(server.client, size)
    const reader = file.open(FileMode.ReadOnly)
    try {
        const sent = await sendPieces(
            async offset => {
                reader.offset = offset
                const body = await reader.readBytes(Math.min(chunkBytes, size - offset))
                const path = `/api/settings/backups/uploads/${encodeURIComponent(id)}?offset=${offset}`
                const response = await expoFetch(addressOf(server, path), {
                    method: 'PUT',
                    headers: {
                        ...authHeaders(server.credentials),
                        'content-type': 'application/octet-stream',
                    },
                    body,
                    signal,
                })
                const answer: unknown = await response.json().catch(() => null)
                if (!response.ok) throw parseApiError(response.status, answer)
                return answer as Piece
            },
            onProgress,
            signal
        )
        return sent
    } catch (error) {
        await cancelUpload(server.client, id).catch(() => undefined)
        throw error
    } finally {
        reader.close()
    }
}

interface Piece {
    readonly receivedBytes: number
    readonly name: string | null
}

const TRIES = 3

/** One piece after the other, until the server names the backup it made of them. */
export async function sendPieces(
    send: (offset: number) => Promise<Piece>,
    onProgress: (sentBytes: number) => void,
    signal: AbortSignal,
    wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))
): Promise<string> {
    let offset = 0
    let failures = 0
    for (;;) {
        if (signal.aborted) throw new Error('Stopped')
        try {
            const { receivedBytes, name } = await send(offset)
            if (name !== null) return name
            offset = receivedBytes
            failures = 0
            onProgress(offset)
        } catch (error) {
            failures += 1
            // A refusal is an answer. Only a connection that broke is worth another try.
            const refused =
                error instanceof MobileApiError && error.status >= 400 && error.status < 500
            if (signal.aborted || refused || failures > TRIES) throw error
            await wait(failures * 1_000)
        }
    }
}
