interface PreviewMetadataProps {
    readonly target?: Readonly<Record<string, unknown>>
}

export function PinterestPinLink({ target }: PreviewMetadataProps) {
    const link = typeof target?.link === 'string' ? target.link : null
    if (link === null || link.trim().length === 0) return null
    return (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded bg-surface-inset px-1.5 py-0.5 font-mono">{link}</span>
        </div>
    )
}
