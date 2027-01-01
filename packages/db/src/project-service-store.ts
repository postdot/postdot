import { projectServiceNames, type ProjectServiceId } from '@postdot/core'

import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

interface Row {
    id: string
    project_id: string
    service: string
    connected_by: string
    state: 'pending' | 'active' | 'reconnect'
    account: string | null
    rights: string | null
    replace_id: string | null
    client_id: string | null
    expires_at: number | null
    poll_at: number | null
    interval_ms: number | null
    encryption_key_id: string
    nonce: Uint8Array | null
    ciphertext: Uint8Array | null
}

export function createProjectServiceStore({ sql }: DatabaseHandle, cipher: SecretCipher) {
    const find = sql.statement<Row>(
        'select * from project_services where project_id=?1 and id=?2 and service=?3'
    )
    const context = (project: string, service: string, id: string) => ({
        recordId: id,
        purpose: [project, service],
    })
    return {
        async application(service: string) {
            const row = await sql
                .statement<{
                    client_id: string
                    encryption_key_id: string
                    nonce: Uint8Array
                    ciphertext: Uint8Array
                }>('select * from service_settings where service=?1 and ciphertext is not null')
                .get(service)
            if (!row) return null
            const clientSecret = await cipher.decrypt(
                { recordId: service, purpose: ['application', row.client_id] },
                {
                    version: 1,
                    keyId: row.encryption_key_id,
                    nonce: row.nonce,
                    ciphertext: row.ciphertext,
                }
            )
            return { clientId: row.client_id, clientSecret }
        },
        async saveApplication(service: string, clientId: string, clientSecret: string) {
            const box = await cipher.encrypt(
                { recordId: service, purpose: ['application', clientId] },
                clientSecret
            )
            await sql
                .statement(`insert into service_settings(service,client_id,encryption_key_id,nonce,ciphertext) values(?1,?2,?3,?4,?5)
            on conflict(service) do update set client_id=excluded.client_id,encryption_key_id=excluded.encryption_key_id,nonce=excluded.nonce,ciphertext=excluded.ciphertext`)
                .run(service, clientId, box.keyId, box.nonce, box.ciphertext)
        },
        async registration(service: string, register: () => Promise<string>) {
            return sql.exclusive('service-registration:' + service, async () => {
                const current = await sql
                    .statement<{ client_id: string }>(
                        'select client_id from service_settings where service=?1'
                    )
                    .get(service)
                if (current) return current.client_id
                const client = await register()
                await sql
                    .statement('insert into service_settings(service,client_id) values(?1,?2)')
                    .run(service, client)
                return client
            })
        },
        async pending(service: string, digest: string) {
            return sql
                .statement<{ id: string; project_id: string }>(
                    "select id,project_id from project_services where service=?1 and client_id=?2 and state='pending'"
                )
                .get(service, digest)
        },
        async client(service: string) {
            return (
                (
                    await sql
                        .statement<{ client_id: string }>(
                            'select client_id from service_settings where service=?1'
                        )
                        .get(service)
                )?.client_id ?? null
            )
        },
        async configure(service: string, client: string | null) {
            if (client === null)
                await sql.statement('delete from service_settings where service=?1').run(service)
            else
                await sql
                    .statement(
                        'insert into service_settings(service,client_id) values(?1,?2) on conflict(service) do update set client_id=excluded.client_id'
                    )
                    .run(service, client)
        },
        async list(project: string) {
            return (
                await sql
                    .statement<
                        Pick<
                            Row,
                            | 'id'
                            | 'service'
                            | 'connected_by'
                            | 'client_id'
                            | 'account'
                            | 'rights'
                            | 'state'
                            | 'expires_at'
                        >
                    >(
                        "select id,service,connected_by,client_id,account,rights,state,expires_at from project_services where project_id=?1 and state <> 'pending' order by id"
                    )
                    .all(project)
            ).map(row => ({
                id: row.id,
                service: row.service,
                connectedBy: row.connected_by,
                method:
                    row.client_id === null
                        ? 'token'
                        : row.service === 'github'
                          ? 'device'
                          : 'oauth',
                account: row.account,
                rights: row.rights,
                state: row.state,
                expiresAt: row.expires_at === null ? null : Number(row.expires_at),
            }))
        },
        async due(service: string, now: number) {
            return sql
                .statement<{ id: string; project_id: string }>(
                    "select id,project_id from project_services where service=?1 and state='active' and expires_at<=?2 and (poll_at is null or poll_at<=?2) order by expires_at limit 5"
                )
                .all(service, now)
        },
        async expire(now: number) {
            await sql
                .statement("delete from project_services where state='pending' and expires_at<=?1")
                .run(now - 3600000)
        },
        async connected(project: string, service: string, id: string) {
            return !!(await find.get(project, id, service))?.account
        },
        async create(input: {
            replaceId?: string | undefined
            project: string
            service: string
            user: string
            client: string | null
            account: string | null
            rights: string | null
            secret: string
            expires: number | null
            interval?: number
            poll?: number
        }) {
            const id = crypto.randomUUID()
            const box = await cipher.encrypt(
                context(input.project, input.service, id),
                input.secret
            )
            await sql.transaction(async () => {
                if (sql.dialect === 'postgres')
                    await sql
                        .statement('select id from projects where id=?1 for update')
                        .get(input.project)
                if (
                    await sql
                        .statement(
                            "select 1 from resource_lifecycles where kind='project' and resource_id=?1 and state<>'active'"
                        )
                        .get(input.project)
                )
                    throw new Error('Project unavailable')
                await sql
                    .statement(`insert into project_services(id,project_id,service,connected_by,client_id,account,rights,state,expires_at,poll_at,interval_ms,encryption_key_id,nonce,ciphertext,replace_id)
 values(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)`)
                    .run(
                        id,
                        input.project,
                        input.service,
                        input.user,
                        input.client,
                        input.account,
                        input.rights,
                        input.account === null ? 'pending' : 'active',
                        input.expires,
                        input.poll ?? null,
                        input.interval ?? null,
                        box.keyId,
                        box.nonce,
                        box.ciphertext,
                        input.replaceId ?? null
                    )
            }, 'immediate')
            return id
        },
        async locked<T>(
            project: string,
            service: string,
            id: string,
            run: (record: {
                row: Row | null
                read: () => Promise<string>
                save: (
                    account: string,
                    rights: string | null,
                    secret: string,
                    expires: number | null
                ) => Promise<boolean>
                wait: (at: number, interval: number) => Promise<void>
                /** Rewrites a pending row's envelope in place, keeping its state (a minted device grant awaiting enrichment). */
                stash: (secret: string) => Promise<void>
                replace: (grant: {
                    user: string
                    client: string | null
                    account: string
                    rights: string | null
                    secret: string
                    expires: number | null
                    now: number
                }) => Promise<boolean>
                reconnect: () => Promise<void>
                remove: () => Promise<void>
            }) => Promise<T>
        ) {
            // A replacement device flow shares the target's lock without reserving two connections.
            const target = (await find.get(project, id, service))?.replace_id ?? id
            return sql.exclusive('project-service:' + target, async () => {
                const row = await find.get(project, id, service)
                const aad = context(project, service, id)
                return run({
                    row,
                    async read() {
                        if (!row?.nonce || !row.ciphertext)
                            throw new Error('Connection unavailable')
                        return cipher.decrypt(aad, {
                            version: 1,
                            keyId: row.encryption_key_id,
                            nonce: row.nonce,
                            ciphertext: row.ciphertext,
                        })
                    },
                    async save(account, rights, secret, expires) {
                        const box = await cipher.encrypt(aad, secret)
                        return (
                            (
                                await sql
                                    .statement(
                                        `update project_services set state='active',account=?2,rights=?3,expires_at=?4,poll_at=null,interval_ms=null,encryption_key_id=?5,nonce=?6,ciphertext=?7 where id=?1 and project_id=?8 and service=?9`
                                    )
                                    .run(
                                        id,
                                        account,
                                        rights,
                                        expires,
                                        box.keyId,
                                        box.nonce,
                                        box.ciphertext,
                                        project,
                                        service
                                    )
                            ).changes === 1
                        )
                    },
                    async wait(at, interval) {
                        await sql
                            .statement(
                                'update project_services set poll_at=?2,interval_ms=?3 where id=?1 and project_id=?4 and service=?5'
                            )
                            .run(id, at, interval, project, service)
                    },
                    async stash(secret) {
                        const box = await cipher.encrypt(aad, secret)
                        await sql
                            .statement(
                                "update project_services set encryption_key_id=?2,nonce=?3,ciphertext=?4 where id=?1 and project_id=?5 and service=?6 and state='pending'"
                            )
                            .run(id, box.keyId, box.nonce, box.ciphertext, project, service)
                    },
                    async replace(grant) {
                        const box = await cipher.encrypt(
                            context(project, service, target),
                            grant.secret
                        )
                        return sql.transaction(async () => {
                            if (target !== id) {
                                const deleted = await sql
                                    .statement(
                                        "delete from project_services where id=?1 and project_id=?2 and replace_id=?3 and state='pending'"
                                    )
                                    .run(id, project, target)
                                if (!deleted.changes) return false
                            }
                            const updated = await sql
                                .statement(`update project_services set state='active',generation=generation+1,
                                connected_by=?4,client_id=?5,account=?6,rights=?7,expires_at=?8,poll_at=null,interval_ms=null,
                                encryption_key_id=?9,nonce=?10,ciphertext=?11
                                where id=?1 and project_id=?2 and service=?3 and state<>'pending'`)
                                .run(
                                    target,
                                    project,
                                    service,
                                    grant.user,
                                    grant.client,
                                    grant.account,
                                    grant.rights,
                                    grant.expires,
                                    box.keyId,
                                    box.nonce,
                                    box.ciphertext
                                )
                            if (!updated.changes) return false
                            // Recheck the new grant for each source without discarding its current pages.
                            await sql
                                .statement(`update project_sources set next_refresh_at=?3,consecutive_failures=0,
                                state='reading',failure_code=null,failure_reason=null,etag=null,last_modified=null
                                where project_id=?1 and credential_id=?2 and removed_at is null`)
                                .run(project, target, grant.now)
                            return true
                        }, 'immediate')
                    },
                    async reconnect() {
                        await sql.transaction(async () => {
                            await sql
                                .statement(
                                    "update project_services set state='reconnect',nonce=null,ciphertext=null where id=?1 and project_id=?2 and service=?3"
                                )
                                .run(id, project, service)
                            await sql
                                .statement(
                                    "update project_sources set state='failed', failure_code='refused', failure_reason=?3,next_refresh_at=null where project_id=?1 and credential_id=?2"
                                )
                                .run(
                                    project,
                                    id,
                                    `Reconnect ${projectServiceNames[service as ProjectServiceId]}.`
                                )
                        }, 'immediate')
                    },
                    async remove() {
                        await sql
                            .statement(
                                'delete from project_services where id=?1 and project_id=?2 and service=?3'
                            )
                            .run(id, project, service)
                    },
                })
            })
        },
    }
}
export type ProjectServiceStore = ReturnType<typeof createProjectServiceStore>
