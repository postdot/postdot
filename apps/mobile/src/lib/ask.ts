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

/** One name is asked, with the one it begins from. */
export interface NameQuestion extends Answers {
    readonly kind: 'name'
    readonly value: string
    readonly placeholder?: string
    readonly maxLength: number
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

/** Asks for a name, with the dialog of the phone. An empty one changes nothing. */
export function askName(
    question: Omit<NameQuestion, 'kind' | 'onName'>,
    onName: (name: string) => void
): void {
    const keep = (typed: string | undefined) => {
        const name = (typed ?? '').trim().slice(0, question.maxLength)
        if (name !== '') onName(name)
    }
    if (Platform.OS === 'web')
        return keep(window.prompt(question.title, question.value) ?? undefined)
    if (Platform.OS === 'android') return show({ kind: 'name', ...question, onName: keep })
    Alert.prompt(
        question.title,
        question.detail,
        [
            { text: question.no, style: 'cancel' },
            { text: question.yes, onPress: keep },
        ],
        'plain-text',
        question.value
    )
}
