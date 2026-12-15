import { cn } from '../lib/utils'

/**
 * Loading placeholders (audit S19).
 *
 * A skeleton stands in for content whose shape is already known, so the layout
 * does not move when the data lands. Three pieces, and no surface composes its
 * own: `Skeleton` is one block, `SkeletonText` is a paragraph rhythm, and
 * `SkeletonRegion` is the container that announces the read once.
 *
 * The placeholder never animates for a person who asked for reduced motion.
 */

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="skeleton"
            aria-hidden="true"
            className={cn(
                'animate-pulse rounded-md bg-muted motion-reduce:animate-none',
                className
            )}
            {...props}
        />
    )
}

/**
 * A paragraph of placeholder lines. The last line is short, the way a real last
 * line is, so the block does not read as a solid rectangle.
 */
function SkeletonText({
    className,
    lines = 2,
    ...props
}: React.ComponentProps<'div'> & { lines?: number }) {
    return (
        <div
            data-slot="skeleton-text"
            aria-hidden="true"
            className={cn('min-w-0 space-y-2', className)}
            {...props}>
            {Array.from({ length: lines }, (_, index) => (
                <Skeleton
                    key={index}
                    className={cn('h-3.5', index === lines - 1 && lines > 1 ? 'w-1/2' : 'w-full')}
                />
            ))}
        </div>
    )
}

/**
 * The container for a loading region. It marks the region busy and announces it
 * once, politely, so ten placeholder rows are not ten announcements. The live
 * region sits beside the busy container rather than inside it: a live region in
 * a busy subtree is not spoken until the region stops being busy.
 *
 * `label` is a localized sentence such as "Loading…"; it is read by assistive
 * technology and never painted.
 */
function SkeletonRegion({
    children,
    className,
    label,
    ...props
}: React.ComponentProps<'div'> & { readonly label: string }) {
    return (
        <>
            <p className="sr-only" role="status">
                {label}
            </p>
            <div
                data-slot="skeleton-region"
                aria-busy="true"
                className={cn('min-w-0', className)}
                {...props}>
                {children}
            </div>
        </>
    )
}

export { Skeleton, SkeletonRegion, SkeletonText }
