import { isValidProjectTimeZone } from '@postdot/core'
import type { AccessStore, InstallationEvent } from '@postdot/db'
import { Type } from 'typebox'

import { readBoundedRequestBytes } from '../../request-body'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { backupBucketSchema } from './bucket'
import type { ConfirmationRefusal, IdentityConfirmation } from './confirmation'
import { BackupRefusedError, describeProblem, type KnownBackup } from './problems'
import type { BackupService } from './service'
import { uploadChunkBytes } from './uploads'

const nullable = <Schema extends Parameters<typeof Type.Union>[0][number]>(schema: Schema) =>
    Type.Union([schema, Type.Null()])

const problemCode = Type.String({
    description:
        'Why it could not be done: disk_full, not_allowed, busy, stopped, failed, not_a_backup, incomplete, damaged, newer_version, other_media_storage, or bucket_ followed by what the bucket answered.',
})
const problem = {
    code: problemCode,
    neededBytes: nullable(Type.Integer()),
    freeBytes: nullable(Type.Integer()),
}
const refusal = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        neededBytes: Type.Optional(Type.Integer()),
        freeBytes: Type.Optional(Type.Integer()),
    }),
})
const counts = Type.Object({
    projects: Type.Integer(),
    posts: Type.Integer(),
    accounts: Type.Integer(),
    mediaFiles: Type.Integer(),
    missingMediaFiles: Type.Integer(),
})
const contents = {
    origin: Type.Union([
        Type.Literal('automatic'),
        Type.Literal('manual'),
        Type.Literal('before_restore'),
        Type.Literal('command'),
    ]),
    madeBy: nullable(Type.String()),
    postdotVersion: nullable(Type.String()),
    media: Type.Union([Type.Literal('included'), Type.Literal('external')]),
    counts,
}
const backup = Type.Object({
    name: Type.String(),
    size: Type.Integer(),
    createdAt: Type.Integer(),
    onServer: Type.Boolean(),
    inBucket: Type.Boolean(),
    uploaded: Type.Boolean(),
    contents: Type.Union([Type.Object(contents), Type.Null()], {
        description: 'Null for a file that is not a readable backup; it can only be deleted.',
    }),
})
const activity = Type.Object({
    id: Type.String(),
    kind: Type.Union([Type.Literal('backup'), Type.Literal('check'), Type.Literal('restore')]),
    name: nullable(Type.String()),
    step: Type.Union([
        Type.Literal('preparing'),
        Type.Literal('database'),
        Type.Literal('files'),
        Type.Literal('sending'),
        Type.Literal('fetching'),
        Type.Literal('checking'),
        Type.Literal('saving'),
        Type.Literal('stopping'),
    ]),
    doneBytes: Type.Integer(),
    totalBytes: Type.Integer(),
    startedAt: Type.Integer(),
})
const settings = Type.Object({
    automatic: Type.Boolean(),
    hour: Type.Integer({ minimum: 0, maximum: 23 }),
    timeZone: Type.String({ minLength: 1, maxLength: 100 }),
    keepCount: Type.Union([Type.Literal(7), Type.Literal(14), Type.Literal(30)]),
})
const { secretAccessKey: _secret, ...bucketFields } = backupBucketSchema.properties
const bucketView = Type.Object({
    ...bucketFields,
    hasSecret: Type.Boolean(),
    failure: nullable(Type.String()),
})
const view = Type.Object({
    available: Type.Boolean({
        description: 'False with PostgreSQL, which is backed up with its own tools.',
    }),
    address: Type.String({ description: 'Typed by the person who confirms a restore.' }),
    confirmation: Type.Union([Type.Literal('password'), Type.Literal('recent_sign_in')]),
    settings: nullable(settings),
    nextAutomaticAt: nullable(Type.Integer()),
    lastBackupAt: nullable(Type.Integer()),
    failure: nullable(Type.Object({ at: Type.Integer(), ...problem })),
    activity: nullable(activity),
    check: nullable(
        Type.Object({
            id: Type.String(),
            name: Type.String(),
            checkedAt: Type.Integer(),
            problem: nullable(Type.Object(problem)),
            createdAt: nullable(Type.Integer()),
            contents: nullable(Type.Object(contents)),
            accounts: nullable(Type.Union([Type.Literal('kept'), Type.Literal('lost')])),
            changes: nullable(
                Type.Object({
                    postsCreated: Type.Integer(),
                    postsChanged: Type.Integer(),
                    postsPublished: Type.Integer(),
                })
            ),
        })
    ),
    restart: Type.Union([
        Type.Literal('container'),
        Type.Literal('service'),
        Type.Literal('nobody'),
    ]),
    mediaInBucket: Type.Boolean(),
    bucket: nullable(bucketView),
    disk: nullable(
        Type.Object({
            freeBytes: Type.Integer(),
            totalBytes: Type.Integer(),
            neededBytes: Type.Integer(),
            estimatedBytes: Type.Integer(),
            enough: Type.Boolean(),
        })
    ),
    lastRestore: nullable(
        Type.Object({
            at: Type.Integer(),
            succeeded: Type.Boolean(),
            name: nullable(Type.String()),
            by: nullable(Type.String()),
            backupCreatedAt: nullable(Type.Integer()),
            safetyBackupName: nullable(Type.String()),
            accounts: nullable(Type.Union([Type.Literal('kept'), Type.Literal('lost')])),
        })
    ),
    backups: Type.Array(backup),
})
const history = Type.Object({
    events: Type.Array(
        Type.Object({
            id: Type.String(),
            action: Type.String(),
            by: nullable(Type.String()),
            subject: nullable(Type.String()),
            occurredAt: Type.Integer(),
        })
    ),
})
const password = Type.Optional(Type.String({ maxLength: 1024 }))
const nameParams = Type.Object({ name: Type.String({ minLength: 1, maxLength: 200 }) })
const errors = { 401: errorResponse, 403: refusal, 404: refusal, 409: refusal }

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}
const refusalMessages: Readonly<Record<ConfirmationRefusal, string>> = {
    wrong_password: 'This is not your password',
    too_many_attempts: 'Too many attempts; wait five minutes',
    sign_in_again: 'Sign out and sign in again, then try within ten minutes',
}

export interface BackupRoutesOptions {
    readonly service: BackupService
    /** The host people open Studio at. The installation has no other name. */
    readonly address: string
}

interface Caller {
    readonly id: string
    readonly name: string
}

export function registerBackupRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: Pick<AccessStore, 'isInstanceAdmin'>,
    identity: IdentityConfirmation,
    options?: BackupRoutesOptions
) {
    const service = options?.service
    const actor = (user: Caller) => ({ userId: user.id, name: user.name })
    const needService = () => {
        if (service === undefined)
            throw new BackupRefusedError('unavailable', 'Backups are not available')
        return service
    }

    function answer(error: unknown) {
        const found = describeProblem(error)
        const code = error instanceof BackupRefusedError ? error.code : found.code
        if (code === 'failed') throw error
        return {
            status: code === 'not_found' ? (404 as const) : (409 as const),
            body: {
                error: {
                    code,
                    message: error instanceof Error ? error.message : 'The request was refused',
                    ...(found.neededBytes === null ? {} : { neededBytes: found.neededBytes }),
                    ...(found.freeBytes === null ? {} : { freeBytes: found.freeBytes }),
                },
            },
        }
    }

    /** The two questions before anything that shows or replaces everything. */
    async function refuseIdentity(
        user: Caller,
        session: { readonly createdAt: Date } | null,
        headers: Headers,
        given: string | undefined
    ) {
        const reason =
            session === null
                ? 'sign_in_again'
                : await identity.refuse({
                      userId: user.id,
                      signedInAt: new Date(session.createdAt),
                      headers,
                      password: given,
                  })
        return reason === null
            ? null
            : { error: { code: reason, message: refusalMessages[reason] } }
    }

    return app
        .get(
            '/api/settings/backups',
            {
                auth: true,
                response: { 200: view, 401: errorResponse, 403: refusal },
                detail: {
                    operationId: 'listBackups',
                    summary: 'List the backups and how they are made',
                    description:
                        'The backups of the installation, newest first, the schedule, the bucket that receives copies, what runs now and whether the last one failed. Available with SQLite only. Installation administrators; API keys need instance:admin.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status, request, authMethod }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const state = (await service?.view()) ?? { available: false as const }
                const common = {
                    address: options?.address ?? '',
                    confirmation:
                        authMethod === 'session'
                            ? await identity.method(request.headers)
                            : ('password' as const),
                }
                if (!state.available) return { ...unavailableView, ...common }
                const { check, backups, settings: saved, ...rest } = state
                return {
                    ...rest,
                    ...common,
                    settings: saved,
                    check:
                        check === null
                            ? null
                            : {
                                  id: check.id,
                                  name: check.name,
                                  checkedAt: check.checkedAt,
                                  problem: check.problem,
                                  createdAt: check.about?.createdAt ?? null,
                                  contents: toContents(check.about),
                                  accounts: check.secrets,
                                  changes: check.changes,
                              },
                    lastRestore: toLastRestore(await needService().lastRestore()),
                    backups: backups.map(toBackup),
                }
            }
        )
        .put(
            '/api/settings/backups',
            {
                auth: true,
                body: settings,
                response: { 200: settings, 400: refusal, ...errors },
                detail: {
                    operationId: 'saveBackupSettings',
                    summary: 'Change when backups are made and how many are kept',
                    description:
                        'The hour is read in the given time zone. Only automatic backups are removed when there are more than keepCount. API keys need instance:admin.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!isValidProjectTimeZone(body.timeZone))
                    return status(400, {
                        error: { code: 'invalid_input', message: 'Unknown time zone' },
                    })
                try {
                    await needService().saveSettings(body, actor(user))
                    return body
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .post(
            '/api/settings/backups',
            {
                auth: true,
                response: { 202: activity, ...errors },
                detail: {
                    operationId: 'createBackup',
                    summary: 'Back up the installation now',
                    description:
                        'Starts a backup of the database and the media and answers at once. listBackups tells how far it is, then lists it. One at a time. Refused when the disk does not have enough free space for the backup and the reserve. API keys need instance:admin.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                try {
                    return status(202, await needService().create(actor(user)))
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .get(
            '/api/settings/backups/history',
            {
                auth: true,
                response: { 200: history, 401: errorResponse, 403: refusal },
                detail: {
                    operationId: 'listBackupHistory',
                    summary: 'List who made, downloaded, restored or deleted backups',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const events = (await service?.history()) ?? []
                return {
                    events: events.map(event => ({
                        id: event.id,
                        action: event.action,
                        by: event.actor.name,
                        subject: event.subject,
                        occurredAt: event.occurredAt,
                    })),
                }
            }
        )
        .put(
            '/api/settings/backups/bucket',
            {
                auth: true,
                body: Type.Object({
                    ...bucketFields,
                    secretAccessKey: Type.Optional(backupBucketSchema.properties.secretAccessKey),
                    password,
                }),
                response: { 204: Type.Void(), ...errors },
                detail: {
                    operationId: 'saveBackupBucket',
                    summary: 'Send a copy of each backup to a bucket',
                    description:
                        'Checks the bucket by writing, reading and deleting a small object, then saves it encrypted. Asks for the password of the person signed in; not available to API keys.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, session, body, request, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const { password: given, ...input } = body
                const refused = await refuseIdentity(user, session, request.headers, given)
                if (refused !== null) return status(403, refused)
                try {
                    await needService().saveBucket(input, actor(user))
                    return status(204, undefined)
                } catch (error) {
                    const failure = answer(error)
                    return status(failure.status, failure.body)
                }
            }
        )
        .delete(
            '/api/settings/backups/bucket',
            {
                auth: true,
                response: { 204: Type.Void(), ...errors },
                detail: {
                    operationId: 'removeBackupBucket',
                    summary: 'Stop sending backups to the bucket',
                    description: 'The copies already there stay. Not available to API keys.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                await needService().removeBucket(actor(user))
                return status(204, undefined)
            }
        )
        .post(
            '/api/settings/backups/uploads',
            {
                auth: true,
                body: Type.Object({ size: Type.Integer({ minimum: 1 }) }),
                response: {
                    201: Type.Object({ id: Type.String(), chunkBytes: Type.Integer() }),
                    ...errors,
                },
                detail: {
                    operationId: 'startBackupUpload',
                    summary: 'Announce a backup file that will be sent in pieces',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                try {
                    return status(201, await needService().uploads.begin(body.size, user.id))
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .put(
            '/api/settings/backups/uploads/:id',
            {
                auth: true,
                parse: 'none',
                params: Type.Object({ id: Type.String({ minLength: 1, maxLength: 100 }) }),
                query: Type.Object({ offset: Type.Integer({ minimum: 0 }) }),
                response: {
                    200: Type.Object({
                        receivedBytes: Type.Integer(),
                        name: nullable(Type.String()),
                    }),
                    413: refusal,
                    ...errors,
                },
                detail: {
                    operationId: 'sendBackupUpload',
                    summary: 'Send the next piece of a backup file',
                    description:
                        'At most chunkBytes per request, in order. The answer says how much arrived, and names the backup once the file is whole.',
                    requestBody: {
                        required: true,
                        content: {
                            'application/octet-stream': {
                                schema: { type: 'string', format: 'binary' },
                            },
                        },
                    },
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, query, request, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const read = await readBoundedRequestBytes(request, uploadChunkBytes)
                if (!read.ok)
                    return status(413, {
                        error: {
                            code: read.reason === 'empty' ? 'invalid_input' : 'payload_too_large',
                            message: 'Send between one byte and chunkBytes per request',
                        },
                    })
                try {
                    const { uploads } = needService()
                    const sent = await uploads.append(params.id, user.id, query.offset, read.bytes)
                    if (sent.name !== null) await needService().uploaded(sent.name, actor(user))
                    return sent
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .delete(
            '/api/settings/backups/uploads/:id',
            {
                auth: true,
                params: Type.Object({ id: Type.String({ minLength: 1, maxLength: 100 }) }),
                response: { 204: Type.Void(), 401: errorResponse, 403: refusal },
                detail: {
                    operationId: 'cancelBackupUpload',
                    summary: 'Give up sending a backup file',
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                await service?.uploads.cancel(params.id, user.id)
                return status(204, undefined)
            }
        )
        .get(
            '/api/settings/backups/downloads/:ticket',
            {
                auth: true,
                params: Type.Object({ ticket: Type.String({ minLength: 1, maxLength: 100 }) }),
                detail: {
                    operationId: 'downloadBackup',
                    summary: 'Download a backup with a single-use address',
                    description:
                        'The address comes from createBackupDownload, works once, within a minute, and only in the session that asked for it.',
                    responses: {
                        200: {
                            description: 'The backup file',
                            content: {
                                'application/x-tar': {
                                    schema: { type: 'string', format: 'binary' },
                                },
                            },
                        },
                        404: { description: 'The address was used, or expired' },
                    },
                    tags: ['Configuration'],
                },
            },
            async ({ user, session, params, status }) => {
                if (session === null || !(await access.isInstanceAdmin(user.id)))
                    return status(403, denied)
                const file = await service?.redeemDownload(params.ticket, session.id)
                if (file == null)
                    return status(404, {
                        error: { code: 'not_found', message: 'This address no longer works' },
                    })
                return new Response(file.content, {
                    headers: {
                        'content-type': 'application/x-tar',
                        'content-length': String(file.size),
                        'content-disposition': `attachment; filename="${file.name}"`,
                        'cache-control': 'private, no-store',
                    },
                })
            }
        )
        .delete(
            '/api/settings/backups/check',
            {
                auth: true,
                response: { 204: Type.Void(), 401: errorResponse, 403: refusal },
                detail: {
                    operationId: 'forgetBackupCheck',
                    summary: 'Give up restoring the backup that was checked',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                await service?.forgetCheck()
                return status(204, undefined)
            }
        )
        .post(
            '/api/settings/backups/restore',
            {
                auth: true,
                body: Type.Object({
                    checkId: Type.String({ minLength: 1 }),
                    address: Type.String({ minLength: 1, maxLength: 300 }),
                    password,
                }),
                response: { 202: activity, ...errors },
                detail: {
                    operationId: 'restoreBackup',
                    summary: 'Replace everything with the backup that was checked',
                    description:
                        'Saves the present state, then stops the server; the next start puts the backup in place, with deliveries on hold. Asks for the address of the installation and the password of the person signed in; not available to API keys.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, session, body, request, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (body.address.trim().toLowerCase() !== options?.address.toLowerCase())
                    return status(409, {
                        error: {
                            code: 'wrong_address',
                            message: 'Type the address of this installation',
                        },
                    })
                const refused = await refuseIdentity(user, session, request.headers, body.password)
                if (refused !== null) return status(403, refused)
                try {
                    return status(202, needService().restore(body.checkId, actor(user)))
                } catch (error) {
                    const failure = answer(error)
                    return status(failure.status, failure.body)
                }
            }
        )
        .post(
            '/api/settings/backups/:name/check',
            {
                auth: true,
                params: nameParams,
                response: { 202: activity, ...errors },
                detail: {
                    operationId: 'checkBackup',
                    summary: 'Check a backup before restoring it',
                    description:
                        'Reads the whole file and says what a restore would bring and lose. Changes nothing. Not available to API keys.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                try {
                    return status(202, await needService().inspect(params.name))
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .post(
            '/api/settings/backups/:name/download',
            {
                auth: true,
                params: nameParams,
                body: Type.Object({ password }),
                response: {
                    201: Type.Object({ url: Type.String(), expiresAt: Type.Integer() }),
                    ...errors,
                },
                detail: {
                    operationId: 'createBackupDownload',
                    summary: 'Ask for the address of a backup file',
                    description:
                        'Asks for the password of the person signed in, since the file holds every account and message. Not available to API keys.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, session, params, body, request, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const refused = await refuseIdentity(user, session, request.headers, body.password)
                if (refused !== null) return status(403, refused)
                try {
                    const ticket = await needService().issueDownload(
                        params.name,
                        session!.id,
                        actor(user)
                    )
                    return status(201, {
                        url: `/api/settings/backups/downloads/${ticket.id}`,
                        expiresAt: ticket.expiresAt,
                    })
                } catch (error) {
                    const failure = answer(error)
                    return status(failure.status, failure.body)
                }
            }
        )
        .delete(
            '/api/settings/backups/:name',
            {
                auth: true,
                params: nameParams,
                response: { 204: Type.Void(), ...errors },
                detail: {
                    operationId: 'deleteBackup',
                    summary: 'Delete a backup, here and in the bucket',
                    description: 'It cannot be undone. API keys need instance:admin.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                try {
                    await needService().remove(params.name, actor(user))
                    return status(204, undefined)
                } catch (error) {
                    const refused = answer(error)
                    return status(refused.status, refused.body)
                }
            }
        )
}

const unavailableView = {
    available: false,
    settings: null,
    nextAutomaticAt: null,
    lastBackupAt: null,
    failure: null,
    activity: null,
    check: null,
    restart: 'nobody' as const,
    mediaInBucket: false,
    bucket: null,
    disk: null,
    lastRestore: null,
    backups: [],
}

function toContents(about: KnownBackup['about']) {
    if (about === null) return null
    const { origin, madeBy, postdotVersion, media, counts: held } = about
    return { origin, madeBy, postdotVersion, media, counts: held }
}

function toBackup({ about, ...file }: KnownBackup) {
    return { ...file, contents: toContents(about) }
}

function toLastRestore(event: InstallationEvent | null) {
    if (event === null) return null
    const { backupCreatedAt, safetyBackupName, secrets } = event.payload as {
        readonly backupCreatedAt?: number
        readonly safetyBackupName?: string | null
        readonly secrets?: 'kept' | 'lost'
    }
    return {
        at: event.occurredAt,
        succeeded: event.action === 'restore.completed',
        name: event.subject,
        by: event.actor.name,
        backupCreatedAt: backupCreatedAt ?? null,
        safetyBackupName: safetyBackupName ?? null,
        accounts: secrets ?? null,
    }
}
