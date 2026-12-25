import {
    emptyLinksPage,
    isPubliclyPublished,
    linksPageNetwork,
    linksPageProfileAddress,
    linksPageTakesNetwork,
    readJsonPointer,
    readPrimaryTargetText,
    type ChannelProfileDefinition,
    type LinksPage,
    type LinksPageContent,
} from '@postdot/core'

import type { ChannelDestinationIdentity } from './channel-destination'
import type { DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'

interface PageRow {
    readonly projectId: string
    readonly name: string | null
    readonly enabled: number
    readonly publishedAt: number | null
    readonly contentJson: string
    readonly revision: number
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly updatedAt: number
}

export interface LinksPageProject {
    readonly id: string
    readonly name: string
    readonly timeZone: string
    /** The hash of its picture, or null when it has none. */
    readonly imageSha256: string | null
}

/** Why the posts of a channel cannot be on the page. */
export type LinksPageChannelProblem = 'closed_network' | 'archived'

export interface LinksPageChannel {
    readonly id: string
    readonly name: string
    readonly network: string | null
    /** The public profile it publishes to, when Postdot can tell. */
    readonly profileUrl: string | null
    readonly problem: LinksPageChannelProblem | null
}

export interface LinksPagePicture {
    readonly assetId: string
    readonly representationId: string
    readonly alternativeText: string | null
    readonly width: number | null
    readonly height: number | null
}

/** One post, with every place where it can be read. */
export interface LinksPagePost {
    readonly postId: string
    readonly publishedAt: number
    readonly title: string | null
    readonly text: string
    readonly places: readonly { readonly network: string | null; readonly url: string }[]
    readonly picture: LinksPagePicture | null
}

interface FeedRow {
    readonly id: string
    readonly postId: string
    readonly publishedAt: number
    readonly externalUrl: string
    readonly removal: string | null
    readonly editJson: string | null
    readonly contentJson: string
    readonly profileId: string
    readonly targetId: string
}

/** Publications read at a time, and how many times, before the page makes do with what it has. */
const feedBatch = 60
const feedBatches = 5

const activeProject = `not exists (
    select 1 from resource_lifecycles
    where kind = 'project' and resource_id = p.id and state <> 'active'
)`

const imageSha256 = (url: string | null) =>
    /^\/api\/identity-images\/([a-f0-9]{64})$/.exec(url ?? '')?.[1] ?? null

export function createLinksPageStore(database: DatabaseHandle) {
    const { sql } = database
    const journal = createEventJournalStore(database)
    const columns = `l.project_id as "projectId", l.name, l.enabled, l.published_at as "publishedAt",
        l.content_json as "contentJson", l.revision, l.updated_by as "updatedBy",
        u.name as "updatedByName", l.updated_at as "updatedAt"`
    const joined = 'links_pages l left join "user" u on l.updated_by = u.id'
    const get = sql.statement<PageRow, [string]>(
        `select ${columns} from ${joined} where l.project_id = ?1`
    )
    const open = sql.statement<PageRow, [string]>(
        `select ${columns} from ${joined} join projects p on p.id = l.project_id
         where l.name = ?1 and l.enabled = 1 and ${activeProject}`
    )
    const forwarded = sql.statement<{ readonly name: string }, [string, number]>(
        `select l.name from links_page_former_names f
            join links_pages l on l.project_id = f.project_id
            join projects p on p.id = l.project_id
         where f.name = ?1 and f.expires_at > ?2 and l.enabled = 1 and ${activeProject}`
    )
    const holder = sql.statement<{ readonly projectId: string }, [string, number]>(
        `select project_id as "projectId" from links_pages where name = ?1
         union all
         select project_id as "projectId" from links_page_former_names
         where name = ?1 and expires_at > ?2`
    )
    const project = sql.statement<
        Omit<LinksPageProject, 'imageSha256'> & { readonly imageUrl: string | null },
        [string]
    >(
        `select p.id, p.name, p.time_zone as "timeZone", p.image_url as "imageUrl"
         from projects p where p.id = ?1 and ${activeProject}`
    )
    const insert = sql.statement<
        void,
        [string, string | null, number, number | null, string, string, number]
    >(
        `insert into links_pages (project_id, name, enabled, published_at, content_json, revision,
            created_by, updated_by, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6, ?7, ?7)`
    )
    const update = sql.statement<
        void,
        [string, string | null, number, number | null, string, string, number, number]
    >(
        `update links_pages set name = ?2, enabled = ?3, published_at = ?4, content_json = ?5,
            revision = revision + 1, updated_by = ?6, updated_at = ?7
         where project_id = ?1 and revision = ?8`
    )
    const forgetName = sql.statement<void, [string, number]>(
        'delete from links_page_former_names where name = ?1 or expires_at <= ?2'
    )
    const keepName = sql.statement<void, [string, string, number]>(
        `insert into links_page_former_names (name, project_id, expires_at) values (?1, ?2, ?3)
         on conflict (name) do update set project_id = excluded.project_id,
             expires_at = excluded.expires_at`
    )
    const actor = sql.statement<{ readonly id: string }, [string, string]>(
        `select id from actors where project_id = ?1 and subject_id = ?2 and kind = 'human'
         order by created_at, id limit 1`
    )
    const addActor = sql.statement<void, [string, string, string, number]>(
        `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
         values (?1, ?2, 'human', ?3, coalesce((select name from "user" where id = ?3), ?3), ?4, ?4)`
    )
    const channels = sql.statement<
        {
            readonly id: string
            readonly name: string
            readonly state: string
            readonly attachment: string
            readonly websiteUrl: string | null
            readonly identityJson: string | null
            readonly profileJson: string
        },
        [string]
    >(
        `select c.id, c.name, c.state, c.attachment_state as "attachment",
            c.website_url as "websiteUrl", c.destination_identity_json as "identityJson",
            v.profile_json as "profileJson"
         from project_channel_contexts c
            join channel_profile_versions v on v.id = c.profile_version_id
         where c.project_id = ?1 order by c.name, c.id`
    )
    const profile = sql.statement<{ readonly profileJson: string }, [string]>(
        'select profile_json as "profileJson" from channel_profile_versions where id = ?1'
    )
    const feedFrom = `select p.id, p.post_id as "postId", p.published_at as "publishedAt",
            p.external_url as "externalUrl", p.remote_removal_state as "removal",
            p.remote_edit_content_json as "editJson", t.content_json as "contentJson",
            t.profile_version_id as "profileId", t.id as "targetId"
         from publications p
            join posts on posts.project_id = p.project_id and posts.id = p.post_id
                and posts.deleted_at is null
            join publication_target_revisions t on t.project_id = p.project_id
                and t.id = p.target_revision_id
            join project_channel_contexts c on c.project_id = p.project_id and c.id = p.channel_id
                and c.state = 'active' and c.attachment_state = 'active'
         where p.project_id = ?1 and p.state = 'published' and p.external_url is not null
            and coalesce(p.imported_visibility, 'public') = 'public'`
    // The chosen channels are few and vary from page to page: a statement for each count.
    const chosen = (count: number, first: number) =>
        `p.channel_id in (${Array.from({ length: count }, (_, at) => `?${first + at}`).join(', ')})`
    const pictures = sql.statement<
        {
            readonly position: number
            readonly assetId: string
            readonly representationId: string
            readonly alternativeText: string | null
            readonly kind: string
            readonly recipeJson: string | null
            readonly width: number | null
            readonly height: number | null
        },
        [string, string]
    >(
        `select m.position, m.asset_id as "assetId", r.id as "representationId",
            m.accessibility_text as "alternativeText", r.kind, r.recipe_json as "recipeJson",
            r.width, r.height
         from publication_revision_media m
            join media_assets a on a.project_id = m.project_id and a.id = m.asset_id
                and a.state = 'ready'
            join media_representations r on r.project_id = m.project_id and r.asset_id = m.asset_id
                and r.state = 'ready' and r.family = 'image'
         where m.project_id = ?1 and m.target_revision_id = ?2
         order by m.position, r.created_at desc, r.id`
    )

    const read = (row: PageRow): LinksPage => ({
        projectId: row.projectId,
        name: row.name,
        enabled: Number(row.enabled) === 1,
        publishedAt: row.publishedAt === null ? null : Number(row.publishedAt),
        // What a later version adds starts from its default.
        content: { ...emptyLinksPage, ...(JSON.parse(row.contentJson) as LinksPageContent) },
        revision: Number(row.revision),
        updatedBy: row.updatedBy,
        updatedByName: row.updatedByName,
        updatedAt: Number(row.updatedAt),
    })

    /** The first picture, reduced when the library holds a reduced copy of it. */
    async function firstPicture(projectId: string, targetId: string) {
        const found = await pictures.all(projectId, targetId)
        const first = found.filter(item => item.position === found[0]?.position)
        const reduced = first.find(
            item =>
                item.kind === 'derived' &&
                (JSON.parse(item.recipeJson ?? '{}') as { variant?: string }).variant === 'preview'
        )
        const picture = reduced ?? first.find(item => item.kind === 'original')
        return picture === undefined
            ? null
            : {
                  assetId: picture.assetId,
                  representationId: picture.representationId,
                  alternativeText: picture.alternativeText,
                  width: picture.width,
                  height: picture.height,
              }
    }

    return {
        transaction<T>(operation: () => Promise<T>): Promise<T> {
            return sql.transaction(operation, 'immediate')
        },
        async get(projectId: string): Promise<LinksPage | null> {
            const row = await get.get(projectId)
            return row === null ? null : read(row)
        },
        /** The page visitors read at this name, only while it is on. */
        async open(name: string): Promise<LinksPage | null> {
            const row = await open.get(name)
            return row === null ? null : read(row)
        },
        /** Where a name left behind leads today. */
        async forwarded(name: string, now: number): Promise<string | null> {
            return (await forwarded.get(name, now))?.name ?? null
        },
        /** Whether another project holds this name, now or for some days more. */
        async nameTaken(projectId: string, name: string, now: number): Promise<boolean> {
            return (await holder.all(name, now)).some(row => row.projectId !== projectId)
        },
        async project(projectId: string): Promise<LinksPageProject | null> {
            const row = await project.get(projectId)
            if (row === null) return null
            const { imageUrl, ...found } = row
            return { ...found, imageSha256: imageSha256(imageUrl) }
        },
        /** False when somebody saved first. */
        async save(input: {
            readonly projectId: string
            readonly name: string | null
            readonly enabled: boolean
            readonly publishedAt: number | null
            readonly content: LinksPageContent
            /** The revision these changes were made on; zero for a first save. */
            readonly revision: number
            readonly userId: string
            readonly at: number
            /** A name to keep for this project after a renaming. */
            readonly former: { readonly name: string; readonly expiresAt: number } | null
        }): Promise<boolean> {
            const values = [
                input.projectId,
                input.name,
                input.enabled ? 1 : 0,
                input.publishedAt,
                JSON.stringify(input.content),
                input.userId,
                input.at,
            ] as const
            if (input.revision === 0) await insert.run(...values)
            else if ((await update.run(...values, input.revision)).changes !== 1) return false
            if (input.name !== null) await forgetName.run(input.name, input.at)
            if (input.former !== null)
                await keepName.run(input.former.name, input.projectId, input.former.expiresAt)
            return true
        },
        /** What the project's activity tells. */
        async record(input: {
            readonly projectId: string
            readonly userId: string
            readonly name: string
            readonly payload: Readonly<Record<string, string | null>>
            readonly at: number
        }): Promise<void> {
            let actorId = (await actor.get(input.projectId, input.userId))?.id
            if (actorId === undefined) {
                actorId = crypto.randomUUID()
                await addActor.run(actorId, input.projectId, input.userId, input.at)
            }
            await journal.append({
                projectId: input.projectId,
                actorId,
                name: input.name,
                version: 1,
                subject: { type: 'project', id: input.projectId },
                payload: input.payload,
                occurredAt: input.at,
            })
        },
        /** Every channel of the project, with the reason when its posts cannot be shown. */
        async channels(projectId: string): Promise<LinksPageChannel[]> {
            return (await channels.all(projectId)).map(row => {
                const network = linksPageNetwork(
                    (JSON.parse(row.profileJson) as ChannelProfileDefinition).execution
                )
                const account =
                    row.identityJson === null
                        ? null
                        : (JSON.parse(row.identityJson) as ChannelDestinationIdentity)
                return {
                    id: row.id,
                    name: row.name,
                    network,
                    profileUrl: linksPageProfileAddress({
                        network,
                        websiteUrl: row.websiteUrl,
                        account,
                    }),
                    problem: !linksPageTakesNetwork(network)
                        ? 'closed_network'
                        : row.state !== 'active' || row.attachment !== 'active'
                          ? 'archived'
                          : null,
                }
            })
        },
        /**
         * The public posts of the chosen channels, newest first, once each however many channels
         * they went to. `held` comes first when it is one of them. The posts in `except` are
         * passed over.
         */
        async posts(input: {
            readonly projectId: string
            readonly channelIds: readonly string[]
            readonly except: readonly string[]
            readonly held: string | null
            readonly limit: number
        }): Promise<LinksPagePost[]> {
            const { projectId, channelIds, limit } = input
            if (channelIds.length === 0 || limit === 0) return []
            const profiles = new Map<string, ChannelProfileDefinition | null>()
            const except = new Set(input.except)
            const found = new Map<string, Omit<LinksPagePost, 'picture'> & { targets: string[] }>()

            async function take(rows: readonly FeedRow[], most: number) {
                for (const row of rows) {
                    if (except.has(row.postId)) continue
                    if (!found.has(row.postId) && found.size >= most) continue
                    if (!profiles.has(row.profileId)) {
                        const json = (await profile.get(row.profileId))?.profileJson
                        profiles.set(
                            row.profileId,
                            json === undefined ? null : (JSON.parse(json) as never)
                        )
                    }
                    const definition = profiles.get(row.profileId)
                    if (!definition) continue
                    const content = JSON.parse(row.contentJson) as Record<string, unknown>
                    const network = linksPageNetwork(definition.execution)
                    // Anything but a refused removal may have worked.
                    const removed = row.removal !== null && row.removal !== 'failed'
                    const { externalUrl } = row
                    if (!isPubliclyPublished({ network, content, externalUrl, removed })) continue
                    const known = found.get(row.postId)
                    const place = { network, url: externalUrl }
                    if (known !== undefined) {
                        const places = known.places.some(other => other.network === network)
                            ? known.places
                            : [...known.places, place]
                        found.set(row.postId, {
                            ...known,
                            places,
                            targets: [...known.targets, row.targetId],
                        })
                        continue
                    }
                    const edit = JSON.parse(row.editJson ?? '{}') as {
                        text?: string
                        title?: string
                    }
                    const headline = definition.fieldBindings.find(
                        field => field.semantic === 'headline'
                    )
                    const title =
                        edit.title ??
                        (headline ? readJsonPointer(content as never, headline.path) : null)
                    found.set(row.postId, {
                        postId: row.postId,
                        publishedAt: Number(row.publishedAt),
                        title: typeof title === 'string' && title.trim() !== '' ? title : null,
                        text:
                            edit.text ?? readPrimaryTargetText(definition, content as never) ?? '',
                        places: [place],
                        targets: [row.targetId],
                    })
                }
            }

            if (input.held !== null) {
                await take(
                    await sql
                        .statement<FeedRow, string[]>(
                            `${feedFrom} and p.post_id = ?2 and ${chosen(channelIds.length, 3)}
                             order by p.published_at desc, p.id desc limit ${feedBatch}`
                        )
                        .all(projectId, input.held, ...channelIds),
                    1
                )
            }
            const page = sql.statement<FeedRow, (string | number)[]>(
                `${feedFrom}
                    and (p.published_at < ?2 or (p.published_at = ?2 and p.id < ?3))
                    and ${chosen(channelIds.length, 4)}
                 order by p.published_at desc, p.id desc limit ${feedBatch}`
            )
            let before: readonly [number, string] = [Number.MAX_SAFE_INTEGER, '']
            for (let batch = 0; batch < feedBatches; batch += 1) {
                const rows = await page.all(projectId, ...before, ...channelIds)
                await take(rows, limit)
                const last = rows.at(-1)
                if (last === undefined || rows.length < feedBatch || found.size >= limit) break
                before = [Number(last.publishedAt), last.id]
            }

            const posts: LinksPagePost[] = []
            for (const { targets, ...post } of found.values()) {
                let picture: LinksPagePicture | null = null
                for (const target of targets) picture ??= await firstPicture(projectId, target)
                posts.push({ ...post, picture })
            }
            return posts
        },
    }
}

export type LinksPageStore = ReturnType<typeof createLinksPageStore>
