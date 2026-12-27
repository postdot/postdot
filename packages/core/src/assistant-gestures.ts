/**
 * The gestures of the logo: what the Assistant is doing, always beside its word.
 *
 * Plain data, so that Studio and the phone draw the same thing. An accessory says the action, the
 * face gives the mood. To add a gesture, name it here, give it its nodes and use it: the renderers
 * know shapes and motions, not gestures.
 */

export type AssistantGesture =
    | 'thinking'
    | 'reading'
    | 'searching'
    | 'writing'
    | 'waiting'
    | 'done'
    | 'failed'
    | 'listening'

/** `ink` is the colour of the text, `hole` the surface behind the logo. */
export type GestureTone = 'ink' | 'hole' | 'accent' | 'soft' | 'white'

/** A moment of a motion. What it leaves out is at rest. */
export interface GestureStep {
    /** From 0 to 1, along the motion. */
    readonly at: number
    readonly x?: number
    readonly y?: number
    readonly scale?: number | readonly [number, number]
    /** Degrees. */
    readonly turn?: number
    readonly opacity?: number
    /** How much of a stroke is drawn, from 0 to 1. */
    readonly drawn?: number
}

export interface GestureMotion {
    readonly seconds: number
    /** Between two steps. */
    readonly ease: 'ease' | 'ease-in-out' | 'linear'
    readonly delay?: number
    /** Comes back the way it went. */
    readonly alternate?: true
    /** The point that scaling and turning leave in place. */
    readonly around?: readonly [number, number]
    readonly steps: readonly GestureStep[]
}

interface Paint {
    readonly fill?: GestureTone
    readonly stroke?: GestureTone
    readonly width?: number
    readonly opacity?: number
    readonly motion?: GestureMotion
}

export type GestureNode =
    | ({
          readonly shape: 'path'
          readonly d: string
          /** Of a stroke that draws itself, for a client that cannot ask for a share of it. */
          readonly length?: number
      } & Paint)
    | ({
          readonly shape: 'circle'
          readonly cx: number
          readonly cy: number
          readonly r: number
      } & Paint)
    | ({
          readonly shape: 'rect'
          readonly x: number
          readonly y: number
          readonly across: number
          readonly down: number
          readonly rx: number
      } & Paint)
    | {
          readonly shape: 'group'
          readonly x?: number
          readonly y?: number
          readonly motion?: GestureMotion
          readonly nodes: readonly GestureNode[]
      }

/** Room for the accessories around the logo, in its own units. */
export const GESTURE_VIEW = { x: 8, y: -6, width: 136, height: 122 } as const

/** Every stroke of an accessory has the same weight, with round ends. */
const LINE = 7

const line = (d: string, motion?: GestureMotion, length?: number): GestureNode => ({
    shape: 'path',
    d,
    stroke: 'accent',
    width: LINE,
    ...(motion ? { motion } : {}),
    ...(length === undefined ? {} : { length }),
})
const group = (
    nodes: readonly GestureNode[],
    more: { x?: number; y?: number; motion?: GestureMotion } = {}
): GestureNode => ({ shape: 'group', nodes, ...more })

const tail: GestureNode = {
    shape: 'path',
    d: 'M18 76H61.5L30.2 109.2C25.4 113.8 18 110.4 18 103.8V76Z',
    fill: 'ink',
    opacity: 0.42,
}
const face: GestureNode = {
    shape: 'path',
    d: 'M48.5 18H79.5A30.5 30.5 0 0 1 79.5 79H31A13 13 0 0 0 18 92V48.5A30.5 30.5 0 0 1 48.5 18Z',
    fill: 'ink',
}

const blink: GestureMotion = {
    seconds: 4.6,
    ease: 'ease',
    steps: [{ at: 0 }, { at: 0.95 }, { at: 0.975, scale: [1, 0.1] }, { at: 1 }],
}

const EYES = [54, 78] as const

/** Two eyes; `motions` replaces the blink, one for each eye. */
function eyes({
    x = 0,
    y = 0,
    middle = 48.5,
    size = [10, 20] as readonly [number, number],
    motion,
    motions,
}: {
    x?: number
    y?: number
    middle?: number
    size?: readonly [number, number]
    /** Of the look, both eyes together. */
    motion?: GestureMotion
    motions?: readonly [GestureMotion | null, GestureMotion | null]
} = {}): GestureNode {
    const [across, down] = size
    return group(
        EYES.map((cx, index): GestureNode => {
            const own = motions ? motions[index] : blink
            return {
                shape: 'rect',
                x: cx - across / 2,
                y: middle - down / 2,
                across,
                down,
                rx: across / 2,
                fill: 'hole',
                ...(own ? { motion: { ...own, around: [cx, middle] } } : {}),
            }
        }),
        { x, y, ...(motion ? { motion } : {}) }
    )
}

/** A nod or a tilt turns around the neck, where the tail begins. */
const neck = [45.6, 92] as const

const bubble = (cx: number, cy: number, r: number, delay: number): GestureNode => ({
    shape: 'circle',
    cx,
    cy,
    r,
    fill: 'accent',
    motion: {
        seconds: 2.4,
        ease: 'ease',
        delay,
        around: [cx, cy],
        steps: [
            { at: 0, y: 8, scale: 0.4, opacity: 0 },
            { at: 0.18 },
            { at: 0.7 },
            { at: 0.9, y: -4, opacity: 0 },
            { at: 1, y: -4, opacity: 0 },
        ],
    },
})

/** The eye under the lens grows while the other one narrows, then they trade. */
const peer = (
    first: number | readonly [number, number],
    then: number | readonly [number, number]
) =>
    ({
        seconds: 3.6,
        ease: 'ease-in-out',
        steps: [
            { at: 0, scale: first },
            { at: 0.32, scale: first },
            { at: 0.5, scale: then },
            { at: 0.82, scale: then },
            { at: 1, scale: first },
        ],
    }) satisfies GestureMotion
const NARROW = [1, 0.3] as const
const WIDE = 1.42

/** The pencil follows the wave it draws, and waits at its end. */
const pencil = [
    [0, 0, 0],
    [0.09, 6, -5],
    [0.19, 12, 0],
    [0.28, 18, 4],
    [0.38, 24, 0],
    [0.47, 30, -5],
    [0.56, 36, 0],
    [0.66, 42, 4],
    [0.75, 48, 0],
    [0.92, 48, 0],
    [1, 0, 0],
] as const

const lens = (x: number): GestureNode => ({
    shape: 'rect',
    x,
    y: 33,
    across: 27,
    down: 31,
    rx: 12,
    stroke: 'accent',
    width: LINE,
})

const cup = (x: number): GestureNode => ({
    shape: 'rect',
    x,
    y: 34,
    across: 19,
    down: 31,
    rx: 8.5,
    fill: 'accent',
    stroke: 'hole',
    width: 3.5,
    motion: {
        seconds: 1.5,
        ease: 'ease-in-out',
        around: [x + 9.5, 49.5],
        steps: [{ at: 0 }, { at: 0.25, scale: 1.13 }, { at: 0.6 }, { at: 1 }],
    },
})

const smile: GestureNode = {
    shape: 'path',
    d: 'M47 52q7-11 14 0M71 52q7-11 14 0',
    stroke: 'hole',
    width: 6.5,
}

export const assistantGestures: Readonly<Record<AssistantGesture, readonly GestureNode[]>> = {
    /** A thought rises in three bubbles. */
    thinking: [
        tail,
        face,
        eyes({ x: 7, y: -8 }),
        bubble(98, 8, 5, 0),
        bubble(113, 3, 7, 0.28),
        bubble(132, 5, 9.5, 0.56),
    ],
    /** Glasses, and eyes that follow the lines. */
    reading: [
        tail,
        face,
        eyes({
            // Smaller than usual, to fit in the glasses.
            size: [8, 16],
            motions: [null, null],
            motion: {
                seconds: 2.4,
                ease: 'ease',
                steps: [
                    { at: 0, x: -4, y: -3 },
                    { at: 0.42, x: 5, y: -3 },
                    { at: 0.5, x: -4, y: 4 },
                    { at: 0.92, x: 5, y: 4 },
                    { at: 1, x: -4, y: -3 },
                ],
            },
        }),
        lens(39),
        lens(68),
        line('M95 44l11-4M39 44l-11-4'),
    ],
    /** A magnifying glass goes from one eye to the other. */
    searching: [
        tail,
        face,
        eyes({ motions: [peer(NARROW, WIDE), peer(WIDE, NARROW)] }),
        group(
            [
                {
                    shape: 'circle',
                    cx: 78,
                    cy: 49,
                    r: 19,
                    stroke: 'accent',
                    width: LINE,
                },
                line('M92 63l18 18'),
            ],
            {
                motion: {
                    seconds: 3.6,
                    ease: 'ease-in-out',
                    steps: [
                        { at: 0 },
                        { at: 0.32 },
                        { at: 0.5, x: -24 },
                        { at: 0.82, x: -24 },
                        { at: 1 },
                    ],
                },
            }
        ),
    ],
    /** A pencil draws its line. */
    writing: [
        tail,
        face,
        eyes({ x: 4, y: 6 }),
        line(
            'M66 106q6-11 12 0t12 0 12 0 12 0',
            {
                seconds: 2.2,
                ease: 'linear',
                steps: [{ at: 0, drawn: 0 }, { at: 0.75 }, { at: 0.92 }, { at: 1, opacity: 0 }],
            },
            68.01
        ),
        {
            shape: 'path',
            d: 'M66 106l4-15 26-26 11 11-26 26z',
            fill: 'accent',
            stroke: 'hole',
            width: 4,
            motion: {
                seconds: 2.2,
                ease: 'linear',
                steps: pencil.map(([at, x, y]) => ({ at, x, y })),
            },
        },
    ],
    /** The head leans, with a question. */
    waiting: [
        tail,
        group([face, eyes()], {
            motion: {
                seconds: 3.6,
                ease: 'ease-in-out',
                around: neck,
                steps: [
                    { at: 0 },
                    { at: 0.12 },
                    { at: 0.3, turn: -8 },
                    { at: 0.8, turn: -8 },
                    { at: 1 },
                ],
            },
        }),
        group(
            [
                { shape: 'circle', cx: 120, cy: 16, r: 19, fill: 'accent' },
                {
                    shape: 'path',
                    d: 'M113.5 12a6.5 6.5 0 1 1 9.5 5.8c-2 1.2-3 2-3 4',
                    stroke: 'white',
                    width: 4.6,
                },
                { shape: 'circle', cx: 120, cy: 28, r: 2.8, fill: 'white' },
            ],
            {
                motion: {
                    seconds: 3.6,
                    ease: 'ease-in-out',
                    around: [120, 16],
                    steps: [
                        { at: 0, scale: 0.86 },
                        { at: 0.12, scale: 0.86 },
                        { at: 0.3, scale: 1.1 },
                        { at: 0.4 },
                        { at: 0.8 },
                        { at: 1, scale: 0.86 },
                    ],
                },
            }
        ),
    ],
    /** A smile, a hop and a check. */
    done: [
        tail,
        group([face, smile], {
            motion: {
                seconds: 3.4,
                ease: 'ease',
                steps: [
                    { at: 0 },
                    { at: 0.09, y: -9 },
                    { at: 0.18 },
                    { at: 0.24, y: -3 },
                    { at: 0.3 },
                    { at: 1 },
                ],
            },
        }),
        group(
            [
                { shape: 'circle', cx: 112, cy: 84, r: 20, fill: 'accent' },
                {
                    shape: 'path',
                    d: 'M103 85l7 7 12-14',
                    length: 28.34,
                    stroke: 'white',
                    width: 6,
                    motion: {
                        seconds: 3.4,
                        ease: 'ease',
                        steps: [
                            { at: 0, drawn: 0 },
                            { at: 0.12, drawn: 0 },
                            { at: 0.26 },
                            { at: 1 },
                        ],
                    },
                },
            ],
            {
                motion: {
                    seconds: 3.4,
                    ease: 'ease',
                    around: [112, 84],
                    steps: [
                        { at: 0, scale: 0 },
                        { at: 0.12, scale: 1.15 },
                        { at: 0.18 },
                        { at: 1 },
                    ],
                },
            }
        ),
    ],
    /** Low eyes under a small rain cloud. */
    failed: [
        tail,
        face,
        eyes({ middle: 54.5, size: [10, 13] }),
        group(
            [
                {
                    shape: 'path',
                    d: 'M100 20a10 10 0 0 1 3-19.5 14 14 0 0 1 26 3A9 9 0 0 1 128 20z',
                    fill: 'soft',
                },
                line('M106 28v7M116 28v7M126 28v7', {
                    seconds: 0.9,
                    ease: 'linear',
                    steps: [
                        { at: 0, y: -4, opacity: 0 },
                        { at: 0.4, y: 1.2 },
                        { at: 1, y: 9, opacity: 0 },
                    ],
                }),
            ],
            {
                motion: {
                    seconds: 4,
                    ease: 'ease-in-out',
                    alternate: true,
                    steps: [{ at: 0 }, { at: 1, x: 5 }],
                },
            }
        ),
    ],
    /** Headphones, and a head that follows the sound. */
    listening: [
        tail,
        group([face, eyes(), line('M26 40C28 -2 100 -2 102 40'), cup(15), cup(94)], {
            motion: {
                seconds: 1.5,
                ease: 'ease-in-out',
                around: [44.4, 92],
                steps: [{ at: 0 }, { at: 0.4, turn: 3.5, x: -0.15, y: 2.5 }, { at: 1 }],
            },
        }),
    ],
}

const looks = new Set(['search', 'see_design', 'open_tools'])

/** Whether a tool only looks something up: its step then says so, and names what was looked up. */
export const isLookupTool = (name: string) => /^(?:list|read|show)_/u.test(name) || looks.has(name)

/** What the logo does while a tool runs: it searches, reads, or writes. */
export function gestureOfTool(name: string, reads: boolean): AssistantGesture {
    if (/search|find/u.test(name)) return 'searching'
    return reads ? 'reading' : 'writing'
}
