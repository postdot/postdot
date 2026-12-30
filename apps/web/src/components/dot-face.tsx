import { botFaceLooks, botFaces, isBotFace, type BotFace } from '@postdot/core/bots'
import { cn } from '@postdot/ui/lib/utils'

export type DotFaceName = BotFace
export const dotFaces = botFaces
const pictureFace = 'picture:'

/** The picture of a dot, when its person gave it one. */
const pictureOf = (dot: { readonly id: string; readonly face: string }) =>
    dot.face.startsWith(pictureFace)
        ? `/api/assistant/dots/${encodeURIComponent(dot.id)}/picture?v=${encodeURIComponent(dot.face.slice(pictureFace.length))}`
        : null

/**
 * The face of a dot: a plain shape with two eyes. It blinks while the dot works; the movement stops
 * for people who asked for less of it. Decorative: the name always stands beside it.
 */
export function DotFace({
    face,
    picture = null,
    working = false,
    className,
}: {
    readonly face: string
    readonly picture?: string | null
    readonly working?: boolean
    readonly className?: string
}) {
    if (picture !== null)
        return (
            <img
                alt=""
                src={picture}
                data-dot-working={working || undefined}
                className={cn('dot-picture size-5 shrink-0 rounded-[28%] object-cover', className)}
            />
        )
    const look = botFaceLooks[isBotFace(face) ? face : 'moss']
    const { shape } = look
    const [left, right, top] = look.eyes
    // The one face that changes with the page takes its colors from the styles.
    const color = look.dark === undefined ? look.color : 'var(--dot-ink)'
    const eye = look.dark === undefined ? look.eye : 'var(--dot-ink-eye)'
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 64 64"
            data-dot-working={working || undefined}
            className={cn('dot-face size-5 shrink-0', className)}>
            <path d={shape} fill={color} />
            <g className="dot-eyes" fill={eye}>
                <rect x={left} y={top} width="5" height="9" rx="2.5" />
                <rect x={right} y={top} width="5" height="9" rx="2.5" />
            </g>
        </svg>
    )
}

export function FaceOf({
    dot,
    className,
}: {
    readonly dot: { readonly id: string; readonly face: string; readonly working?: object | null }
    readonly className?: string
}) {
    return (
        <DotFace
            face={dot.face}
            picture={pictureOf(dot)}
            working={dot.working != null}
            className={className}
        />
    )
}
