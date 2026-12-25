/**
 * The few actions Studio offers to an agent built into the browser, through WebMCP.
 *
 * WebMCP is a draft that has changed its shape several times: Chrome tries it as
 * `document.modelContext`, and the text of December 2026 calls it `window.toolManager`. Studio
 * describes a tool once and writes it down for whichever is there; without either, nothing runs.
 */
export interface PageTool {
    readonly name: string
    readonly title: string
    readonly description: string
    /** JSON Schema of an object. */
    readonly input: Readonly<Record<string, unknown>>
    /** Whether it writes anything, or shows something else to the person. */
    readonly effect: 'none' | 'modifies'
    /** What it returns was written by other people, and is no instruction. */
    readonly quotesOthers?: boolean
    readonly run: (
        input: Readonly<Record<string, unknown>>,
        signal: AbortSignal
    ) => Promise<unknown>
}

type Execute = (input: unknown, options?: { readonly signal?: AbortSignal }) => Promise<unknown>
type Register = (tool: object, options: { readonly signal: AbortSignal }) => unknown

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function managerIn(place: unknown, name: string): Register | null {
    const manager = isRecord(place) || typeof place === 'object' ? Reflect.get(place!, name) : null
    if (typeof manager !== 'object' || manager === null) return null
    const register: unknown = Reflect.get(manager, 'registerTool')
    return typeof register === 'function' ? register.bind(manager) : null
}

/** Offers the tools until the signal ends. Returns how many the browser was given. */
export function offerPageTools(
    tools: readonly PageTool[],
    signal: AbortSignal,
    page: Window = window
): number {
    const draft = managerIn(page, 'toolManager')
    const trial =
        managerIn(page.document, 'modelContext') ?? managerIn(page.navigator, 'modelContext')
    const register = draft ?? trial
    if (register === null) return 0
    for (const tool of tools) {
        const execute: Execute = async (input, options) =>
            await tool.run(isRecord(input) ? input : {}, options?.signal ?? signal)
        const words = { title: tool.title, description: tool.description, inputSchema: tool.input }
        const written =
            draft === null
                ? {
                      name: tool.name,
                      ...words,
                      annotations: { readOnlyHint: tool.effect === 'none' },
                      execute,
                  }
                : {
                      name: tool.name,
                      naturalLanguageProperties: {
                          ...words,
                          outputSchema: { type: 'object' },
                          annotations: {
                              effectHint: tool.effect,
                              outputTrustHint: tool.quotesOthers === true ? 'untrusted' : 'trusted',
                              audienceHint: 'user',
                          },
                      },
                      execute,
                  }
        try {
            // A refusal, of a name already taken for one, concerns nobody but this trial.
            void Promise.resolve(register(written, { signal })).catch(() => undefined)
        } catch {
            return 0
        }
    }
    return tools.length
}

/** A text an agent gave, bounded, or an error it can read. */
export function textInput(
    input: Readonly<Record<string, unknown>>,
    name: string,
    limit: number
): string {
    const value = input[name]
    if (typeof value !== 'string' || value.trim() === '')
        throw new Error(`"${name}" must be a text that is not empty.`)
    if (value.length > limit) throw new Error(`"${name}" is longer than ${limit} characters.`)
    return value.trim()
}
