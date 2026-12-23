/**
 * Whether the last request reached the server. The query cache keeps showing what it has when a
 * request fails, which is right, but nothing said so: a queue read an hour ago in a tunnel looked
 * exactly like a live one.
 */
export class Reachability {
    private unreachable = false
    private readonly listeners = new Set<() => void>()

    /** True from the first request that got no answer until one does. */
    readonly isUnreachable = (): boolean => this.unreachable

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    report(answered: boolean): void {
        if (this.unreachable === !answered) return
        this.unreachable = !answered
        for (const listener of this.listeners) listener()
    }

    /** Any answer counts, a refusal included; a request the app gave up itself says nothing. */
    watch<Args extends [unknown, RequestInit?]>(
        fetcher: (...args: Args) => Promise<Response>
    ): (...args: Args) => Promise<Response> {
        return async (...args) => {
            try {
                const response = await fetcher(...args)
                this.report(true)
                return response
            } catch (error) {
                if (args[1]?.signal?.aborted !== true) this.report(false)
                throw error
            }
        }
    }
}

export const reachability = new Reachability()
