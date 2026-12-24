import type { Answer, Job, Measured, MeasureRequest, Rendered, RenderRequest } from './protocol'

export type * from './protocol'

export class RendererError extends Error {
    constructor(
        /** `busy` and `unavailable` may work later; `failed` is about this design. */
        readonly reason: 'unavailable' | 'busy' | 'failed' | 'timeout',
        message: string
    ) {
        super(message)
    }
}

export interface RendererOptions {
    /** What to run: the program, then its arguments. */
    readonly command: readonly string[]
    /** An idle renderer ends, and gives its memory back. */
    readonly idleMs?: number
    readonly timeoutMs?: number
    /** Designs waiting for their turn; more are refused. */
    readonly waiting?: number
}

export interface DesignRenderer {
    render(request: RenderRequest): Promise<Rendered>
    measure(request: MeasureRequest): Promise<Measured>
    /** Whether a process exists right now. */
    readonly running: () => boolean
    stop(): void
}

type Child = Bun.Subprocess<'ignore', 'ignore', 'ignore'>

/**
 * Draws designs in a process of its own, one at a time. It starts with the first design and
 * ends when idle. It receives no environment, so that a picture made to break the decoder
 * would find no secret, and a design that takes too long takes only that process with it.
 */
export function createDesignRenderer({
    command,
    idleMs = 60_000,
    timeoutMs = 20_000,
    waiting = 16,
}: RendererOptions): DesignRenderer {
    let child: Child | null = null
    let idle: ReturnType<typeof setTimeout> | undefined
    let last = 0
    let queued = 0
    let turn: Promise<unknown> = Promise.resolve()
    let current: { readonly id: number; readonly settle: (answer: Answer | null) => void } | null =
        null

    function stop() {
        clearTimeout(idle)
        const ended = child
        child = null
        ended?.kill('SIGKILL')
    }

    function start(): Child {
        if (child !== null) return child
        const started: Child = Bun.spawn([...command], {
            env: { LANG: 'C.UTF-8' },
            stdin: 'ignore',
            stdout: 'ignore',
            stderr: 'ignore',
            serialization: 'advanced',
            ipc: message => {
                const answer = message as Answer
                if (current?.id === answer.id) current.settle(answer)
            },
            onExit: exited => {
                if (child !== exited) return
                child = null
                current?.settle(null)
            },
        })
        // It never keeps the server from stopping.
        started.unref()
        child = started
        return started
    }

    async function run(job: Omit<Job, 'id'>): Promise<Rendered | Measured> {
        clearTimeout(idle)
        last += 1
        const id = last
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
            const answer = await new Promise<Answer | null>((settle, fail) => {
                current = { id, settle }
                timer = setTimeout(() => {
                    stop()
                    fail(new RendererError('timeout', 'The design took too long to draw'))
                }, timeoutMs)
                try {
                    start().send({ ...job, id })
                } catch {
                    stop()
                    fail(new RendererError('unavailable', 'The renderer could not start'))
                }
            })
            if (answer === null)
                throw new RendererError('unavailable', 'The renderer stopped unexpectedly')
            if (!answer.ok) throw new RendererError('failed', answer.message)
            return answer.result
        } finally {
            clearTimeout(timer)
            current = null
            idle = setTimeout(stop, idleMs)
            idle.unref()
        }
    }

    function queue(job: Omit<Job, 'id'>): Promise<Rendered | Measured> {
        if (queued >= waiting)
            return Promise.reject(new RendererError('busy', 'Too many designs are being drawn'))
        queued += 1
        const mine = turn.then(() => run(job)).finally(() => (queued -= 1))
        turn = mine.catch(() => undefined)
        return mine
    }

    return {
        render: request =>
            queue({ kind: 'render', request } as Omit<Job, 'id'>) as Promise<Rendered>,
        measure: request =>
            queue({ kind: 'measure', request } as Omit<Job, 'id'>) as Promise<Measured>,
        running: () => child !== null,
        stop,
    }
}
