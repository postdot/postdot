import type { DatabaseHandle } from '../client'
import { containsCaseInsensitiveSql, jsonExtractTextSql } from '../sql/dialect'

export interface SearchResult {
    readonly kind: 'post' | 'channel' | 'project' | 'media' | 'publication'
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly title: string
    readonly description: string
    readonly contentType?: string | null
}

/** Callers supply the live authorized project set, never historical actors. */
export function createSearchStore(database: DatabaseHandle) {
    const dialect = database.sql.dialect
    return {
        async search(
            projectIds: readonly string[],
            query: string,
            references = false
        ): Promise<SearchResult[]> {
            return database.sql.transaction(async () => {
                if (projectIds.length === 0 || (!references && query.trim().length < 2)) return []
                const parameters = projectIds.map(() => '?').join(',')
                const needle = query.trim()
                const results: SearchResult[] = []
                for (const kind of ['project', 'channel', 'post'] as const) {
                    // Channels are workspace-owned; a project searches the ones it actively uses.
                    const table =
                        kind === 'project'
                            ? 'projects'
                            : kind === 'channel'
                              ? 'project_channel_contexts'
                              : 'posts'
                    // Channels are searched while attached; posts in the trash are not found (ADR-107).
                    const active =
                        kind === 'channel'
                            ? "and item.attachment_state = 'active'"
                            : kind === 'post'
                              ? 'and item.deleted_at is null'
                              : ''
                    const title =
                        kind === 'post'
                            ? `coalesce(${jsonExtractTextSql(dialect, 'item.source_content', ['headline'])}, item.title, '')`
                            : 'item.name'
                    const matchingTitle =
                        kind === 'post' ? `${title} || ' ' || coalesce(item.title, '')` : title
                    const body =
                        kind === 'post'
                            ? `coalesce(${jsonExtractTextSql(dialect, 'item.source_content', ['body', 'text'])}, '')`
                            : "''"
                    const projectColumn = kind === 'project' ? 'item.id' : 'item.project_id'
                    const join =
                        kind === 'project'
                            ? ''
                            : 'join projects project on project.id = item.project_id'
                    const projectName = kind === 'project' ? 'item.name' : 'project.name'
                    const rows = await database.sql
                        .statement<Omit<SearchResult, 'kind'>, string[]>(`
                    select item.id, ${projectColumn} as projectId, ${projectName} as projectName,
                           ${title} as title, substr(${body}, 1, 180) as description
                    from ${table} item ${join}
                    where ${projectColumn} in (${parameters}) ${active}
                      and (${containsCaseInsensitiveSql(dialect, matchingTitle, '?')} or ${containsCaseInsensitiveSql(dialect, body, '?')})
                    order by item.updated_at desc, item.id asc limit 10
                `)
                        .all(...projectIds, needle, needle)
                    results.push(...rows.map(row => ({ ...row, kind })))
                }
                if (references) {
                    const title = `coalesce(${jsonExtractTextSql(dialect, 'post.source_content', ['headline'])}, post.title, '')`
                    const publications = await database.sql
                        .statement<Omit<SearchResult, 'kind'>, string[]>(`
                            select item.id, item.project_id as projectId, project.name as projectName,
                                   ${title} as title, channel.name as description
                            from publications item
                            join posts post on post.id = item.post_id and post.project_id = item.project_id
                            join projects project on project.id = item.project_id
                            join channels channel on channel.id = item.channel_id
                            where item.project_id in (${parameters})
                              and post.deleted_at is null
                              and (${containsCaseInsensitiveSql(dialect, title, '?')}
                                or ${containsCaseInsensitiveSql(dialect, 'channel.name', '?')})
                            order by item.updated_at desc, item.id asc limit 10
                        `)
                        .all(...projectIds, needle, needle)
                    return [
                        ...results,
                        ...publications.map(row => ({ ...row, kind: 'publication' as const })),
                    ]
                }
                const media = await database.sql
                    .statement<Omit<SearchResult, 'kind'>, string[]>(`
                select item.id, item.project_id as projectId, project.name as projectName,
                       item.original_filename as title,
                       coalesce(item.default_accessibility_text, '') as description,
                       (select coalesce(detected_content_type, declared_content_type)
                        from media_representations where asset_id = item.id
                          and state = 'ready' and kind = 'original' limit 1) as contentType
                from media_assets item join projects project on project.id = item.project_id
                where item.project_id in (${parameters}) and item.state = 'ready'
                  and item.archived_at is null
                  and (${containsCaseInsensitiveSql(dialect, 'item.original_filename', '?')}
                    or ${containsCaseInsensitiveSql(dialect, "coalesce(item.default_accessibility_text, '')", '?')})
                order by item.updated_at desc, item.id asc limit 10
            `)
                    .all(...projectIds, needle, needle)
                results.push(
                    ...media.map(row => ({
                        ...row,
                        kind: 'media' as const,
                        description: row.description.slice(0, 180),
                    }))
                )
                return results
            }, 'immediate')
        },
    }
}
