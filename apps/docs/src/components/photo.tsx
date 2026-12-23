export type PhotoName =
    | 'bay'
    | 'boats'
    | 'heron'
    | 'lighthouse'
    | 'low-tide'
    | 'marsh'
    | 'sandpipers'
    | 'wake'

/** A CC0 photograph of the site (`public/photos/SOURCES.txt`). Decorative: its scene is described. */
export function Photo({
    name,
    className,
}: {
    readonly name: PhotoName
    readonly className?: string
}) {
    return (
        <picture>
            <source srcSet={`/photos/${name}.avif`} type="image/avif" />
            <img
                className={className}
                src={`/photos/${name}.webp`}
                alt=""
                loading="lazy"
                decoding="async"
            />
        </picture>
    )
}
