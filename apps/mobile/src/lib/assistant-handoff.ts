/**
 * A draft goes to the assistant and comes back to the composer it left. Both screens are open at
 * once, one over the other, so this is kept in memory: a text is no route parameter.
 */
let prompt: string | null = null
let composer: ((text: string) => void) | null = null

/** Leaves a prompt for the assistant that is about to open, and says who waits for the answer. */
export function handToAssistant(words: string, onAnswer: (text: string) => void): void {
    prompt = words
    composer = onAnswer
}

/** The prompt left for the assistant, once. */
export function takeAssistantPrompt(): string | null {
    const words = prompt
    prompt = null
    return words
}

/** Gives a text to the composer that waits under the assistant. False when none does. */
export function answerComposer(text: string): boolean {
    if (composer === null) return false
    composer(text)
    composer = null
    return true
}

/** The composer closed: nobody waits any more. */
export function forgetComposer(): void {
    composer = null
}
