import * as m from '@/paraglide/messages.js'

interface PreviewMetadataProps {
    readonly target?: Readonly<Record<string, unknown>>
}

export function ArticleStatus({ target }: PreviewMetadataProps) {
    const series = typeof target?.series === 'string' ? target.series.trim() : ''
    const draft = target?.published === false
    return draft || series ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {draft ? (
                <span className="rounded bg-surface-inset px-1.5 py-0.5 font-medium">
                    {m.publication_preview_devto_draft()}
                </span>
            ) : null}
            {series ? <span>{m.publication_preview_devto_series({ series: series })}</span> : null}
        </div>
    ) : null
}

export function ArticleTags({ target }: PreviewMetadataProps) {
    const tags = Array.isArray(target?.tags)
        ? target.tags.filter(
              (item): item is string => typeof item === 'string' && item.trim() !== ''
          )
        : []
    return tags.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
            {tags.map((tag, index) => (
                <li key={`${tag}-${index}`}>#{tag}</li>
            ))}
        </ul>
    ) : null
}
