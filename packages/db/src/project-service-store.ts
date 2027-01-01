import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

interface Row {
    id: string
    project_id: string
    service: string
    connected_by: string
    state: 'pending' | 'active' | 'renewing' | 'reconnect'
    account: string | null
    rights: string | null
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
                            | 'account'
                            | 'rights'
                            | 'state'
                            | 'expires_at'
                        >
                    >(
                        "select id,service,connected_by,account,rights,state,expires_at from project_services where project_id=?1 and state <> 'pending' order by id"
                    )
                    .all(project)
            ).map(row => ({
                id: row.id,
                service: row.service,
                connectedBy: row.connected_by,
                account: row.account,
                rights: row.rights,
                state: row.state,
                expiresAt: row.expires_at === null ? null : Number(row.expires_at),
            }))
        },
        async due(service: string, now: number) {
            return sql
                .statement<{ id: string; project_id: string }>(
                    "select id,project_id from project_services where service=?1 and (state='renewing' or (state='active' and expires_at<=?2)) order by expires_at limit 5"
                )
                .all(service, now)
        },
        async expire(now: number) {
            await sql
                .statement("delete from project_services where state='pending' and expires_at<=?1")
                .run(now - 3600000)
        },
        async create(input: {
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
                    .statement(`insert into project_services(id,project_id,service,connected_by,client_id,account,rights,state,expires_at,poll_at,interval_ms,encryption_key_id,nonce,ciphertext)
 values(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)`)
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
                        box.ciphertext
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
                renewing: () => Promise<boolean>
                reconnect: () => Promise<void>
                remove: () => Promise<void>
            }) => Promise<T>
        ) {
            return sql.exclusive('project-service:' + id, async () => {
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
                    async renewing() {
                        return (
                            (
                                await sql
                                    .statement(
                                        "update project_services set state='renewing' where id=?1 and project_id=?2 and service=?3 and state='active'"
                                    )
                                    .run(id, project, service)
                            ).changes === 1
                        )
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
                                    "update project_sources set state='failed', failure_code='refused', failure_reason='Reconnect GitHub.',next_refresh_at=null where project_id=?1 and credential_id=?2"
                                )
                                .run(project, id)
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
