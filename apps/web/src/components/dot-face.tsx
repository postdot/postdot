import { botFaces, type BotFace } from '@postdot/core/bots'
import { cn } from '@postdot/ui/lib/utils'

/**
 * The face of a dot: a plain shape with two eyes. It blinks while the dot works; the movement stops
 * for people who asked for less of it. Decorative: the name always stands beside it.
 */
const faces = {
    moss: {
        color: '#2f6b4f',
        shape: 'M32 5C46 5 58 16 58 31c0 16-11 28-26 28S6 48 6 33C6 17 17 5 32 5Z',
        eyes: [22, 37, 26],
    },
    sky: {
        color: '#2952cc',
        shape: 'M14 8h36a8 8 0 0 1 8 8v24L42 57H14a8 8 0 0 1-8-8V16a8 8 0 0 1 8-8Z',
        eyes: [21, 36, 25],
    },
    berry: {
        color: '#b8315f',
        shape: 'M32 4c9 13 24 20 24 34 0 12-10 21-24 21S8 50 8 38C8 24 23 17 32 4Z',
        eyes: [22, 37, 33],
    },
    sun: {
        color: '#e8c93a',
        shape: 'M6 32a26 26 0 0 1 52 0v18a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8Z',
        eyes: [22, 37, 28],
    },
    plum: {
        color: '#6b4bc4',
        shape: 'M22 7h20l15 15v20L42 57H22L7 42V22Z',
        eyes: [22, 37, 26],
    },
    ink: {
        color: 'var(--dot-ink)',
        shape: 'M8 30C8 14 20 6 34 6s24 10 24 24c0 6-3 9-3 14 0 9-8 14-21 14C17 58 8 47 8 30Z',
        eyes: [24, 39, 25],
    },
} as const satisfies Record<
    BotFace,
    {
        readonly color: string
        readonly shape: string
        readonly eyes: readonly [number, number, number]
    }
>

export type DotFaceName = BotFace
export const dotFaces = botFaces
const pictureFace = 'picture:'

/** The picture of a dot, when its person gave it one. */
const pictureOf = (dot: { readonly id: string; readonly face: string }) =>
    dot.face.startsWith(pictureFace)
        ? `/api/assistant/dots/${encodeURIComponent(dot.id)}/picture?v=${encodeURIComponent(dot.face.slice(pictureFace.length))}`
        : null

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
    const { color, shape, eyes } = faces[face in faces ? (face as DotFaceName) : 'moss']
    const [left, right, top] = eyes
    const eye = face === 'sun' ? '#1c1c1c' : face === 'ink' ? 'var(--dot-ink-eye)' : '#fff'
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
