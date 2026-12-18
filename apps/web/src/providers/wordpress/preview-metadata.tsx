import * as m from '@/paraglide/messages.js'

interface PreviewMetadataProps {
    readonly target?: Readonly<Record<string, unknown>>
}

export function WordPressArticleStatus({ target }: PreviewMetadataProps) {
    return target?.status === 'draft' ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded bg-surface-inset px-1.5 py-0.5 font-medium">
                {m.publication_preview_wordpress_draft()}
            </span>
        </div>
    ) : null
}
