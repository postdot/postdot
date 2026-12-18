interface PreviewMetadataProps {
    readonly target?: Readonly<Record<string, unknown>>
}

export function HashnodeArticleTags({ target }: PreviewMetadataProps) {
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
