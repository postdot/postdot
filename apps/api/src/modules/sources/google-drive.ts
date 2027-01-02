// cspell:words onepick mimetypes usercontent googleusercontent
import { isIP } from 'node:net'

import { projectSourceLimits, type ProjectSourceLimits } from '@postdot/core'
import { createNetworkControlledBinaryFetcher } from '@postdot/custom-http'
import type { ProjectServiceStore } from '@postdot/db'

import { FileSourceError, readFileDocuments, splitSheetDocuments } from './file-reader'
import {
    createAccess,
    seconds,
    serviceNetwork,
    ServiceError,
    type Json,
    type ServiceOptions,
} from './service'
import { serviceAuthorization } from './service-authorization'
import { SourceHttpError } from './source-http'

const service = 'google-drive'
const scope = 'https://www.googleapis.com/auth/drive.file'
const server = {
    issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
}
/** A grant made only for one media import: held in memory until its copies finish, then dropped. */
export interface DriveMediaGrant {
    access: string
    refresh: string | null
    refreshUntil: number | null
    expires: number
}

export const driveCallback = '/api/services/google-drive/callback'
export const filePattern = '^[a-zA-Z0-9_-]{1,256}$'
const validId = new RegExp(filePattern, 'u')
export const driveAddressPrefix = 'https://drive.google.com/open?id='
const addressPrefix = driveAddressPrefix
const files = 'https://www.googleapis.com/drive/v3/files/'
const spreadsheet = 'application/vnd.google-apps.spreadsheet'
type Sheet = {
    properties: { title: string }
    data?: { rowData?: { values?: { formattedValue?: string }[] }[] }[]
}

function sheetRows(bytes: Uint8Array) {
    const book = JSON.parse(new TextDecoder().decode(bytes)) as { sheets: Sheet[] }
    return book.sheets.map(sheet => ({
        title: sheet.properties.title,
        rows:
            sheet.data?.flatMap(
                grid =>
                    grid.rowData?.map(
                        row => row.values?.map(cell => cell.formattedValue ?? '').join('\t') ?? ''
                    ) ?? []
            ) ?? [],
    }))
}
const exportsByType = new Map([
    ['application/vnd.google-apps.document', 'text/plain'],
    ['application/vnd.google-apps.presentation', 'text/plain'],
])
const downloads = ['text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'application/pdf']

function grant(data: Json, now: number) {
    const ttl = seconds(data.expires_in)
    if (data.scope !== scope) throw new ServiceError('excess_permissions')
    if (
        !ttl ||
        typeof data.access_token !== 'string' ||
        !data.access_token ||
        typeof data.refresh_token !== 'string' ||
        !data.refresh_token
    )
        throw new ServiceError('unavailable')
    const renewal = seconds(data.refresh_token_expires_in)
    return {
        secret: {
            access: data.access_token,
            refresh: data.refresh_token,
            refreshUntil: renewal
                ? now + renewal
                : typeof data.previousExpiry === 'number'
                  ? data.previousExpiry
                  : null,
        },
        expires: now + ttl,
    }
}

export function createDriveService(
    store: ProjectServiceStore,
    options: ServiceOptions & { apiOrigin: string; webOrigin: string }
) {
    const { now, request, json } = serviceNetwork(options)
    const injectedFetcher = options.fetcher
    const auth = serviceAuthorization(store, service, server, driveCallback, options, now)
    const host = auth.callback.hostname
    /** Google sends nobody back to an address without a domain name and https, save on one's own machine. */
    const addressAccepted =
        auth.available &&
        (['localhost', '127.0.0.1', '[::1]'].includes(host) ||
            (!isIP(host) && host.includes('.') && !host.endsWith('.local')))
    const binary = createNetworkControlledBinaryFetcher({
        privateDestinations: [],
        maxResponseBytes: projectSourceLimits.maxFileBytes,
    })
    const download = serviceNetwork({
        ...options,
        fetcher:
            options.fetcher ??
            (async (input, init) => {
                const response = await binary(input, init)
                return new Response(response.bodyTruncated ? null : new Uint8Array(response.body), {
                    status: response.bodyTruncated ? 413 : response.status,
                })
            }),
    })
    async function settings() {
        const clientId = await store.client(service)
        return {
            clientId,
            callbackUrl: auth.callback.href,
            addressAccepted,
            oauthAvailable: addressAccepted && !!clientId,
        }
    }
    async function exchange(clientId: string, params: Record<string, string>) {
        const app = await store.application(service)
        if (!app || app.clientId !== clientId) throw new ServiceError('not_configured')
        const response = await request(server.tokenEndpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                ...params,
                client_id: clientId,
                client_secret: app.clientSecret,
            }),
        })
        if (!response.ok && ![400, 401].includes(response.status))
            throw new ServiceError('unavailable')
        const data = await json(response)
        if (!response.ok && !data.error) throw new ServiceError('unavailable')
        return data
    }
    const { use, connect, ...shared } = createAccess(
        store,
        service,
        now,
        async (client, refresh, previousExpiry) => {
            // Another client is configured now: this connection's grant was made for the
            // previous one and can never renew, a definite loss. No application at all is
            // only temporary: restoring the same one must let the connection resume.
            const configured = await store.client(service)
            if (configured !== null && configured !== client) return { error: 'invalid_grant' }
            const data = await exchange(client, {
                grant_type: 'refresh_token',
                refresh_token: refresh,
            })
            // Google normally returns only new access. Keep the original renewal grant and deadline.
            return {
                ...data,
                refresh_token: data.refresh_token ?? refresh,
                scope: data.scope ?? scope,
                previousExpiry,
            }
        },
        grant
    )
    async function get(access: string, url: string, signal?: AbortSignal, content = false) {
        const response = await (content ? download.request : request)(url, {
            headers: { authorization: 'Bearer ' + access },
            ...(signal ? { signal } : {}),
        })
        if (response.status === 401) throw new ServiceError('invalid_token')
        if (response.status === 404 || response.status === 403) throw new ServiceError('not_found')
        if (response.status === 413)
            throw new FileSourceError('too_large', 'This file is too large to read.')
        if (!response.ok) throw new ServiceError('unavailable')
        return response
    }
    async function metadata(access: string, id: string, signal?: AbortSignal) {
        if (!validId.test(id)) throw new ServiceError('not_found')
        const data = await json(
            await get(
                access,
                files + id + '?supportsAllDrives=true&fields=id,name,mimeType,trashed,size',
                signal
            )
        )
        if (data.id !== id || data.trashed) throw new ServiceError('not_found')
        const mime = String(data.mimeType)
        const format = exportsByType.get(mime)
        const title =
            typeof data.name === 'string' && !data.name.includes(access)
                ? [...data.name.trim()].slice(0, 160).join('')
                : ''
        const size = Number(data.size)
        const knownSize = Number.isFinite(size) && size > 0 ? size : null
        return {
            title: title || 'Google Drive',
            address: addressPrefix + id,
            mime,
            format,
            size: knownSize,
            // Only a direct download has the size it will arrive with: a Google
            // document is exported on the way, and a sheet is read another way.
            tooLarge:
                knownSize !== null &&
                mime !== spreadsheet &&
                !format &&
                knownSize > projectSourceLimits.maxFileBytes,
            readable: mime === spreadsheet || !!format || downloads.includes(mime),
        }
    }
    async function readable(access: string, id: string, signal?: AbortSignal) {
        const file = await metadata(access, id, signal)
        if (!file.readable) throw new ServiceError('unsupported')
        if (file.tooLarge) throw new ServiceError('too_large')
        return file
    }
    /** Renews the one-import grant in place when it is spent, so a long copy keeps its access. */
    async function freshMediaAccess(held: DriveMediaGrant, force = false) {
        if (!force && held.expires > now() + 60_000) return held.access
        if (!held.refresh || (held.refreshUntil !== null && held.refreshUntil <= now()))
            throw new ServiceError('reconnect')
        const clientId = await store.client(service)
        if (!clientId) throw new ServiceError('reconnect')
        const data = await exchange(clientId, {
            grant_type: 'refresh_token',
            refresh_token: held.refresh,
        })
        if (
            [
                'bad_refresh_token',
                'incorrect_client_credentials',
                'invalid_grant',
                'invalid_client',
                'access_denied',
                'revoked',
                'expired_token',
            ].includes(String(data.error))
        )
            throw new ServiceError('reconnect')
        const renewed = grant(
            {
                ...data,
                refresh_token: data.refresh_token ?? held.refresh,
                scope: data.scope ?? scope,
                previousExpiry: held.refreshUntil ?? undefined,
            } as Json,
            now()
        )
        held.access = renewed.secret.access
        held.refresh = renewed.secret.refresh
        held.refreshUntil = renewed.secret.refreshUntil
        held.expires = renewed.expires ?? held.expires
        return held.access
    }
    /**
     * The one host shape a download redirect may land on. Google answers a
     * media download with a signed address on its own content hosts; a
     * redirect anywhere else is refused instead of followed with (or
     * without) the person's bearer token.
     */
    function downloadHostAllowed(hostname: string) {
        return (
            hostname === 'www.googleapis.com' ||
            hostname === 'drive.usercontent.google.com' ||
            hostname === 'docs.google.com' ||
            hostname.endsWith('.googleusercontent.com')
        )
    }
    async function downloadFetch(
        url: string,
        access: string,
        signal: AbortSignal | undefined,
        extraHeaders?: Record<string, string>
    ) {
        let current = url
        let bearer: string | null = access
        for (let hop = 0; hop <= 5; hop += 1) {
            const headers: Record<string, string> = {
                ...extraHeaders,
                ...(bearer === null ? {} : { authorization: 'Bearer ' + bearer }),
            }
            const init = {
                headers,
                redirect: 'manual' as const,
                ...(signal ? { signal } : {}),
            }
            const response = injectedFetcher
                ? await injectedFetcher(current, init)
                : await fetch(current, init)
            if (![301, 302, 303, 307, 308].includes(response.status)) return response
            const location = response.headers.get('location')
            if (location === null) return response
            void response.body?.cancel().catch(() => undefined)
            let next: URL
            try {
                next = new URL(location, current)
            } catch {
                throw new ServiceError('unavailable')
            }
            if (next.protocol !== 'https:' || !downloadHostAllowed(next.hostname))
                throw new ServiceError('unavailable')
            if (next.hostname !== new URL(current).hostname) bearer = null
            current = next.href
        }
        throw new ServiceError('unavailable')
    }
    async function mediaSend(
        grant: DriveMediaGrant,
        url: string,
        signal: AbortSignal | undefined,
        stream: boolean
    ) {
        for (let attempt = 0; ; attempt += 1) {
            const access = await freshMediaAccess(grant, attempt > 0)
            let response: Response
            try {
                if (!stream) {
                    response = await request(url, {
                        headers: { authorization: 'Bearer ' + access },
                        ...(signal ? { signal } : {}),
                    })
                } else {
                    // A download can be far larger than the JSON limit the controlled
                    // fetcher buffers: stream it instead, following only redirects
                    // that stay on Google's own hosts. The import bounds the copy
                    // by size and by time without progress.
                    response = await downloadFetch(url, access, signal)
                }
            } catch (error) {
                if (error instanceof ServiceError) throw error
                throw new ServiceError('unavailable')
            }
            if (response.status === 401) {
                if (attempt === 0) continue
                throw new ServiceError('invalid_token')
            }
            return response
        }
    }
    async function mediaStatus(response: Response) {
        if (response.status === 404) throw new ServiceError('not_found')
        if (response.status === 403) throw new ServiceError('access_denied')
        if (!response.ok) throw new ServiceError('unavailable')
        return response
    }
    async function selection(access: string, id: string) {
        try {
            const file = await metadata(access, id)
            return {
                id,
                title: file.title,
                address: file.address,
                size: file.size,
                problem: !file.readable ? 'unsupported' : file.tooLarge ? 'too_large' : null,
            }
        } catch (error) {
            if (error instanceof ServiceError && error.code === 'not_found')
                return { id, title: null, address: null, size: null, problem: error.code }
            throw error
        }
    }
    return {
        ...shared,
        settings,
        returnUrl: auth.returnUrl,
        async configure(app: { clientId: string; clientSecret: string } | null) {
            if (app) await store.saveApplication(service, app.clientId, app.clientSecret)
            else await store.configure(service, null)
            return settings()
        },
        async start(project: string, user: string, session: string, connectionId?: string) {
            const { clientId } = await settings()
            if (!addressAccepted || !clientId) throw new ServiceError('not_configured')
            if (connectionId && !(await store.connected(project, service, connectionId)))
                throw new ServiceError('not_found')
            return auth.start(project, user, session, connectionId, clientId, [scope], {
                access_type: 'offline',
                prompt: 'consent',
                trigger_onepick: 'true',
                allow_multiple: 'true',
                mimetypes: [spreadsheet, ...exportsByType.keys(), ...downloads].join(','),
            })
        },
        async finish(
            url: URL,
            user: string,
            session: string,
            allowed: (project: string) => Promise<boolean>
        ) {
            let picked: string[] = []
            const result = await auth.finish(
                url,
                user,
                session,
                allowed,
                async (project, flow, code) => {
                    picked = [...new Set(url.searchParams.get('picked_file_ids')?.split(',') ?? [])]
                    if (
                        !picked.length ||
                        picked.length > projectSourceLimits.maxSourcesPerProject ||
                        picked.some(id => !validId.test(id))
                    )
                        throw new ServiceError('refused')
                    const data = await exchange(flow.clientId, {
                        grant_type: 'authorization_code',
                        code,
                        code_verifier: flow.verifier,
                        redirect_uri: auth.callback.href,
                    })
                    if (data.error) throw new ServiceError('refused')
                    const { secret, expires } = grant(data, now())
                    return connect(
                        project,
                        user,
                        secret.access,
                        'Google Drive',
                        expires,
                        () => allowed(project),
                        flow.connectionId,
                        flow.clientId,
                        secret.refresh,
                        { picked, rights: scope, refreshUntil: secret.refreshUntil }
                    )
                }
            )
            return { ...result, picked }
        },
        /** The media import a return belongs to, when it is one: its tab ends on a closing page. */
        importId(url: URL) {
            return auth.importId(url)
        },
        async startMedia(
            project: string,
            user: string,
            session: string | null,
            importId: string,
            contentTypes: readonly string[]
        ) {
            const { clientId } = await settings()
            if (!addressAccepted || !clientId) throw new ServiceError('not_configured')
            return auth.start(
                project,
                user,
                session,
                undefined,
                clientId,
                [scope],
                {
                    access_type: 'offline',
                    prompt: 'consent',
                    trigger_onepick: 'true',
                    allow_multiple: 'true',
                    mimetypes: contentTypes.join(','),
                },
                importId
            )
        },
        async finishMedia(
            url: URL,
            user: string,
            session: string,
            allowed: (project: string) => Promise<boolean>
        ) {
            let picked: string[] = []
            let held: DriveMediaGrant | null = null
            let importId = ''
            const result = await auth.finish(
                url,
                user,
                session,
                allowed,
                async (project, flow, code) => {
                    picked = [...new Set(url.searchParams.get('picked_file_ids')?.split(',') ?? [])]
                    if (
                        !flow.importId ||
                        !picked.length ||
                        picked.length > projectSourceLimits.maxSourcesPerProject ||
                        picked.some(id => !validId.test(id))
                    )
                        throw new ServiceError('refused')
                    const data = await exchange(flow.clientId, {
                        grant_type: 'authorization_code',
                        code,
                        code_verifier: flow.verifier,
                        redirect_uri: auth.callback.href,
                    })
                    if (data.error) throw new ServiceError('refused')
                    const { secret, expires } = grant(data, now())
                    held = {
                        access: secret.access,
                        refresh: secret.refresh,
                        refreshUntil: secret.refreshUntil,
                        expires: expires ?? now(),
                    }
                    importId = flow.importId
                    return flow.importId
                }
            )
            return { project: result.project, importId, picked, grant: held! }
        },
        async mediaMetadata(grant: DriveMediaGrant, id: string, signal?: AbortSignal) {
            if (!validId.test(id)) throw new ServiceError('not_found')
            const response = await mediaStatus(
                await mediaSend(
                    grant,
                    files + id + '?supportsAllDrives=true&fields=id,name,mimeType,trashed,size',
                    signal,
                    false
                )
            )
            const data = await json(response)
            if (data.id !== id || data.trashed) throw new ServiceError('not_found')
            const title =
                typeof data.name === 'string' && !data.name.includes(grant.access)
                    ? [...data.name.trim()].slice(0, 160).join('')
                    : ''
            const size = Number(data.size)
            return {
                title: title || 'Google Drive',
                mime: String(data.mimeType),
                size: Number.isFinite(size) && size > 0 ? size : null,
            }
        },
        async mediaOpen(grant: DriveMediaGrant, id: string, signal: AbortSignal) {
            if (!validId.test(id)) throw new ServiceError('not_found')
            const response = await mediaStatus(
                await mediaSend(
                    grant,
                    files + id + '?alt=media&supportsAllDrives=true',
                    signal,
                    true
                )
            )
            if (response.body === null) throw new ServiceError('unavailable')
            return response.body
        },
        files(project: string, id: string, user: string) {
            return use(
                project,
                id,
                async (access, _internal, picked) => {
                    const selected = []
                    for (let index = 0; index < picked.length; index += 4) {
                        const batch = picked.slice(index, index + 4)
                        selected.push(
                            ...(await Promise.all(batch.map(id => selection(access, id))))
                        )
                    }
                    return { files: selected }
                },
                user
            )
        },
        attach(project: string, id: string, user: string, fileId: string) {
            return use(
                project,
                id,
                async (access, _internal, picked) => {
                    if (!picked.includes(fileId)) throw new ServiceError('forbidden')
                    return readable(access, fileId)
                },
                user
            )
        },
        async read(
            project: string,
            id: string,
            address: string,
            limits: ProjectSourceLimits,
            newId: () => string,
            signal: AbortSignal
        ) {
            try {
                return await use(project, id, async access => {
                    const fileId = address.slice(addressPrefix.length)
                    const file = await readable(access, fileId, signal)
                    const isSheet = file.mime === spreadsheet
                    if (
                        !isSheet &&
                        !file.format &&
                        file.size !== null &&
                        file.size > limits.maxFileBytes
                    )
                        throw new FileSourceError('too_large', 'This file is too large to read.')
                    const path = file.format
                        ? '/export?mimeType=' + encodeURIComponent(file.format)
                        : '?alt=media&supportsAllDrives=true'
                    const bytes = new Uint8Array(
                        await (
                            await get(
                                access,
                                isSheet
                                    ? 'https://sheets.googleapis.com/v4/spreadsheets/' +
                                          fileId +
                                          '?fields=sheets(properties(title),data(rowData(values(formattedValue))))'
                                    : files + fileId + path,
                                signal,
                                true
                            )
                        ).arrayBuffer()
                    )
                    if (bytes.length > limits.maxFileBytes)
                        throw new FileSourceError('too_large', 'This file is too large to read.')
                    const read = isSheet
                        ? splitSheetDocuments(sheetRows(bytes), limits, {
                              path: fileId,
                              title: file.title,
                          })
                        : await readFileDocuments(
                              '',
                              file.format ?? file.mime,
                              bytes,
                              limits,
                              { path: fileId, title: file.title },
                              signal
                          )
                    if (read.documents.some(part => part.body.includes(access)))
                        throw new ServiceError('unavailable')
                    return {
                        partial: read.partial,
                        documents: read.documents.map((part, index) => ({
                            id: newId(),
                            path: part.path,
                            title: part.title,
                            address: index === 0 ? address : `${address}#${index + 1}`,
                            body: part.body,
                        })),
                    }
                })
            } catch (error) {
                if (error instanceof FileSourceError) throw error
                if (error instanceof ServiceError) {
                    if (error.code === 'reconnect') throw error
                    if (error.code === 'too_large')
                        throw new FileSourceError('too_large', 'This file is too large to read.')
                    if (error.code === 'not_found')
                        throw new SourceHttpError(
                            'not_found',
                            'This file is missing or no longer shared.'
                        )
                    if (error.code === 'unsupported')
                        throw new SourceHttpError(
                            'unsupported',
                            'Postdot cannot read this file format.'
                        )
                }
                throw new SourceHttpError('unavailable', 'Google Drive could not be reached.')
            }
        },
        /**
         * Streams the original file (or PDF export for Google Docs/Slides/Sheets) directly from
         * Google Drive without persisting it on disk. Forwards single byte-range requests on
         * binary files and bounds total streamed bytes by `maxBytes`.
         */
        async openOriginal(
            project: string,
            connectionId: string,
            fileId: string,
            streamOptions: {
                readonly rangeHeader?: string | null
                readonly maxBytes?: number
                readonly signal?: AbortSignal
            } = {}
        ): Promise<{
            readonly status: number
            readonly stream: ReadableStream<Uint8Array>
            readonly contentType: string
            readonly filename: string
            readonly contentLength: number | null
            readonly contentRange: string | null
            readonly acceptRanges: boolean
        }> {
            if (!validId.test(fileId)) throw new ServiceError('not_found')
            const maxBytes = streamOptions.maxBytes ?? projectSourceLimits.maxFileBytes
            return use(project, connectionId, async access => {
                const file = await metadata(access, fileId, streamOptions.signal)
                const isGoogleNative = file.mime === spreadsheet || Boolean(file.format)
                if (!isGoogleNative && file.size !== null && file.size > maxBytes) {
                    throw new ServiceError('too_large')
                }
                const targetUrl = isGoogleNative
                    ? `${files}${fileId}/export?mimeType=${encodeURIComponent('application/pdf')}`
                    : `${files}${fileId}?alt=media&supportsAllDrives=true`
                const extraHeaders: Record<string, string> = {}
                if (
                    !isGoogleNative &&
                    typeof streamOptions.rangeHeader === 'string' &&
                    /^bytes=(?:\d+-\d*|-\d+)$/i.test(streamOptions.rangeHeader.trim())
                ) {
                    extraHeaders.range = streamOptions.rangeHeader.trim()
                }
                const response = await downloadFetch(
                    targetUrl,
                    access,
                    streamOptions.signal,
                    extraHeaders
                )
                if (response.status === 401) {
                    void response.body?.cancel().catch(() => undefined)
                    throw new ServiceError('invalid_token')
                }
                if (response.status === 404) {
                    void response.body?.cancel().catch(() => undefined)
                    throw new ServiceError('not_found')
                }
                if (response.status === 403) {
                    void response.body?.cancel().catch(() => undefined)
                    throw new ServiceError('access_denied')
                }
                if (response.status === 416) {
                    void response.body?.cancel().catch(() => undefined)
                    return {
                        status: 416,
                        stream: new ReadableStream<Uint8Array>({ start: c => c.close() }),
                        contentType: isGoogleNative ? 'application/pdf' : file.mime,
                        filename: isGoogleNative ? `${file.title}.pdf` : file.title,
                        contentLength: 0,
                        contentRange: response.headers.get('content-range'),
                        acceptRanges: !isGoogleNative,
                    }
                }
                if (!response.ok || response.body === null) {
                    void response.body?.cancel().catch(() => undefined)
                    throw new ServiceError('unavailable')
                }
                const lengthHeader = response.headers.get('content-length')
                const parsedLength =
                    lengthHeader !== null && /^\d+$/.test(lengthHeader)
                        ? Number(lengthHeader)
                        : null
                if (parsedLength !== null && parsedLength > maxBytes) {
                    void response.body.cancel().catch(() => undefined)
                    throw new ServiceError('too_large')
                }
                let seen = 0
                const bounded = response.body.pipeThrough(
                    new TransformStream<Uint8Array, Uint8Array>({
                        transform(chunk, controller) {
                            seen += chunk.byteLength
                            if (seen > maxBytes) {
                                controller.error(new ServiceError('too_large'))
                                return
                            }
                            controller.enqueue(chunk)
                        },
                    })
                )
                return {
                    status: response.status === 206 ? 206 : 200,
                    stream: bounded,
                    contentType: isGoogleNative
                        ? 'application/pdf'
                        : response.headers.get('content-type') || file.mime,
                    filename: isGoogleNative ? `${file.title}.pdf` : file.title,
                    contentLength: parsedLength,
                    contentRange: response.headers.get('content-range'),
                    acceptRanges: !isGoogleNative,
                }
            })
        },
    }
}
export type DriveService = ReturnType<typeof createDriveService>
