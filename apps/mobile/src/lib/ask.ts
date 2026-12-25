import { Alert, Platform } from 'react-native'

interface Answers {
    readonly title: string
    readonly detail?: string
    readonly yes: string
    readonly no: string
}

/** Something would be lost: two answers, in the middle of the screen. */
export interface Question extends Answers {
    readonly kind: 'confirm'
    /** False for a question that loses nothing. */
    readonly destructive: boolean
    readonly onYes: () => void
}

/** One name or single line of text is asked, with the one it begins from. */
export interface NameQuestion extends Answers {
    readonly kind: 'name'
    readonly value: string
    readonly placeholder?: string
    readonly maxLength: number
    /** When true, an empty answer is accepted instead of closing without effect. */
    readonly allowEmpty?: boolean
    /** Hints a URL keyboard without auto-capitalization, or the digits alone. */
    readonly keyboardType?: 'text' | 'url' | 'number'
    /** Returns a message to show when the typed text cannot be accepted. */
    readonly validate?: (value: string) => string | null
    readonly onName: (name: string) => void
}

export type Asked = Question | NameQuestion

let asked: Asked | null = null
const listeners = new Set<() => void>()

function show(next: Asked | null): void {
    asked = next
    for (const listener of listeners) listener()
}

export const askedNow = (): Asked | null => asked
export function onAsk(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
export const closeQuestion = (): void => show(null)

/** Asks before something is lost, with the dialog of the phone. */
export function askBefore(
    { destructive = true, ...answers }: Answers & { readonly destructive?: boolean },
    onYes: () => void
): void {
    if (Platform.OS === 'web') {
        if (window.confirm([answers.title, answers.detail].filter(Boolean).join('\n\n'))) onYes()
        return
    }
    if (Platform.OS === 'android') return show({ kind: 'confirm', destructive, onYes, ...answers })
    Alert.alert(answers.title, answers.detail, [
        { text: answers.no, style: 'cancel' },
        { text: answers.yes, style: destructive ? 'destructive' : 'default', onPress: onYes },
    ])
}

/** Asks for a name or one line of text, with the dialog of the phone. */
export function askName(
    question: Omit<NameQuestion, 'kind' | 'onName'>,
    onName: (name: string) => void
): void {
    const normalize = (typed: string | undefined) =>
        (typed ?? '').trim().slice(0, question.maxLength)
    const accept = (typed: string | undefined) => {
        const value = normalize(typed)
        if (value === '' && question.allowEmpty !== true) return
        const problem = question.validate?.(value) ?? null
        if (problem !== null) {
            // Keep what was typed and explain what has to change.
            askName({ ...question, value, detail: problem }, onName)
            return
        }
        onName(value)
    }
    if (Platform.OS === 'web') {
        const promptText = [question.title, question.detail].filter(Boolean).join('\n\n')
        const typed = window.prompt(promptText, question.value)
        if (typed !== null) accept(typed)
        return
    }
    if (Platform.OS === 'android') {
        return show({
            kind: 'name',
            ...question,
            onName: typed => {
                const value = normalize(typed)
                if (value === '' && question.allowEmpty !== true) return
                onName(value)
            },
        })
    }
    Alert.prompt(
        question.title,
        question.detail,
        [
            { text: question.no, style: 'cancel' },
            { text: question.yes, onPress: accept },
        ],
        'plain-text',
        question.value,
        question.keyboardType === 'url'
            ? 'url'
            : question.keyboardType === 'number'
              ? 'number-pad'
              : 'default'
    )
}
