/**
 * What the phone's keyboard did to a text, as keys and words for a page that only knows those.
 * A keyboard replaces, corrects and composes; the page is told to erase, then to write.
 */
export interface TypedChange {
    readonly erase: number
    readonly write: string
}

const isJoiner = (point: number) => point === 0x200d
/** Belongs to the emoji before it: a variation, a skin tone or a keycap. */
const continues = (point: number) =>
    point === 0xfe0f || point === 0x20e3 || (point >= 0x1f3fb && point <= 0x1f3ff)
const isFlagLetter = (point: number) => point >= 0x1f1e6 && point <= 0x1f1ff

/** The text in the steps a page's Backspace erases it: an emoji is one, an accent is its own. */
export function eraseSteps(text: string): string[] {
    const steps: string[] = []
    let joined = false
    for (const character of text) {
        const point = character.codePointAt(0)!
        const last = steps.length - 1
        const previous = steps[last]
        const pairsFlag =
            isFlagLetter(point) &&
            previous !== undefined &&
            [...previous].length === 1 &&
            isFlagLetter(previous.codePointAt(0)!)
        if (previous !== undefined && (joined || isJoiner(point) || continues(point) || pairsFlag))
            steps[last] = previous + character
        else steps.push(character)
        joined = isJoiner(point)
    }
    return steps
}

export function typedChange(before: string, after: string): TypedChange {
    const from = eraseSteps(before)
    const to = eraseSteps(after)
    let same = 0
    while (same < from.length && same < to.length && from[same] === to[same]) same += 1
    return { erase: from.length - same, write: to.slice(same).join('') }
}
