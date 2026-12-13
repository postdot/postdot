import * as m from '@/paraglide/messages.js'

interface PreviewMetadataProps {
    readonly target?: Readonly<Record<string, unknown>>
}

export function GhostArticleStatus({ target }: PreviewMetadataProps) {
    return target?.status === 'draft' ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded bg-surface-inset px-1.5 py-0.5 font-medium">
                {m.publication_preview_ghost_draft()}
            </span>
        </div>
    ) : null
}

export function GhostArticleTags({ target }: PreviewMetadataProps) {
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
