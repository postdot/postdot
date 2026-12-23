/**
 * Names one act of creating, so that asking again is safe.
 *
 * The answer to a request can be lost while the server finishes the work: a phone stops waiting,
 * a connection drops. The person presses the button again, and the same content must keep the
 * same name for the server to answer with what it already made. Other content is another act.
 */
export function createSubmissionNames(makeName: () => string) {
    let last: { readonly content: string; readonly name: string } | undefined
    return {
        /** The name for this content: the same one until the content changes or it is done. */
        nameFor(content: unknown): string {
            const serialized = JSON.stringify(content)
            if (last?.content !== serialized) last = { content: serialized, name: makeName() }
            return last.name
        },
        /** The answer came back: the same words written again later are a new post. */
        done() {
            last = undefined
        },
    }
}
