// cspell:ignore øłđðıæœ
import { normalizeAssistantMemoryText } from '@postdot/core'
import { foldSearchText, searchTextTerms } from '@postdot/db'

/** The checks a dot's memory rests on. None of them asks a model. */

/** Letters that no accent rule takes apart. */
const letters: Readonly<Record<string, string>> = {
    ø: 'o',
    ł: 'l',
    đ: 'd',
    ð: 'd',
    ı: 'i',
    æ: 'ae',
    œ: 'oe',
}
const fold = (text: string) =>
    foldSearchText(text.replace(/[\p{Cf}\u0640]/gu, '')).replace(
        /[øłđðıæœ]/gu,
        letter => letters[letter]!
    )

const words = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? []

/** Scripts written without spaces between words, where a term can start anywhere. */
const unspaced = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/u

/**
 * Whether a text contains a term, whatever its accents, case, spacing or punctuation. A short term
 * must be whole words; a long one also counts inside a longer word, such as a hashtag.
 */
export function containsTerm(text: string, term: string): boolean {
    const wanted = words(term).join('')
    if (wanted === '') return false
    const found = words(text)
    if (unspaced.test(wanted)) return found.join('').includes(wanted)
    if (wanted.length >= 6 && found.some(word => word.includes(wanted))) return true
    return found.some((_, start) => {
        let joined = ''
        for (let index = start; index < found.length && joined.length < wanted.length; index++)
            joined += found[index]!
        return joined === wanted || (wanted.length >= 4 && joined === `${wanted}s`)
    })
}

/** What the person wrote themselves: without quoted lines and pasted blocks. */
export function ownWords(text: string): string {
    return text
        .replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[ \t]*$|$(?![\s\S]))/gmu, '\n\u0000\n')
        .replace(/^[ \t]*>.*$/gmu, '\u0000')
}

const classes: readonly (readonly [RegExp, string])[] = [
    [/^\s+$/u, String.raw`\s+`],
    [/^['’‘ʼ`]$/u, "['’‘ʼ`]"],
    [/^["“”„«»]$/u, '["“”„«»]'],
    [/^[-‐‑–—]$/u, '[-‐‑–—]'],
]

/**
 * The words of the person a quote stands for, as they are in the message, or null when they are
 * not there. Only case, spacing and the shape of quotation marks and dashes may differ.
 */
export function findQuote(message: string, quote: string): string | null {
    const wanted = quote.trim().replace(/^["“„«]\s*|\s*["”»]$/gu, '')
    if (searchTextTerms(wanted).length === 0) return null
    const pattern = (wanted.match(/\s+|[^\s]/gu) ?? [])
        .map(
            part =>
                classes.find(([kind]) => kind.test(part))?.[1] ??
                part.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)
        )
        .join('')
    return new RegExp(pattern, 'iu').exec(ownWords(message))?.[0] ?? null
}

/** The start of a word that its plural or its other endings share. */
const stem = (word: string) =>
    /\d/.test(word) || word.length < 6 ? word : word.slice(0, Math.max(5, word.length - 2))

const pairs = (text: string) =>
    unspaced.test(text)
        ? Array.from(text.slice(0, -1), (_, index) => text.slice(index, index + 2))
        : []

/** The parts of a text worth comparing: stems of words of three letters or more, and numbers. */
function parts(text: string): Set<string> {
    return new Set(
        words(text).flatMap(word =>
            unspaced.test(word)
                ? pairs(word)
                : word.length >= 3 || /\d/.test(word)
                  ? [stem(word)]
                  : []
        )
    )
}

/** Whether a statement speaks of what its quote speaks of: they share a word or a number. */
export function speaksOf(statement: string, quote: string): boolean {
    const quoted = parts(quote)
    return [...parts(statement)].some(part => quoted.has(part))
}

/** How many words that carry a meaning, and numbers, two texts have in common. */
export function sharedParts(left: string, right: string): number {
    const known = parts(right)
    const tells = (part: string) => part.length >= 4 || /\d/.test(part) || unspaced.test(part)
    return [...parts(left)].filter(part => tells(part) && known.has(part)).length
}

/**
 * How many words each text shares with a subject, without those that say nothing here: the names of
 * the projects, and words most of the texts hold.
 */
export function likeness(
    subject: string,
    texts: readonly string[],
    names: readonly string[]
): number[] {
    const held = texts.map(parts)
    const named = new Set(names.flatMap(name => [...parts(name)]))
    const wanted = [...parts(subject)].filter(part => {
        const everywhere = held.filter(text => text.has(part)).length
        return (
            (part.length >= 4 || /\d/.test(part) || unspaced.test(part)) &&
            !named.has(part) &&
            (everywhere <= 2 || everywhere <= held.length / 4)
        )
    })
    return held.map(text => wanted.filter(part => text.has(part)).length)
}

/** Whether a statement says what a question asked: its numbers are there, and most of its words. */
export function restsOn(statement: string, question: string): boolean {
    const known = parts(question)
    const said = [...parts(statement)]
    const found = said.filter(part => known.has(part))
    return (
        found.length > 0 &&
        found.length >= said.length * 0.5 &&
        said.every(part => !/\d/.test(part) || known.has(part))
    )
}

/* cspell:disable */
/** A yes in the languages of Postdot, and what people put around it. Any other word is a doubt. */
const yes = new Set(
    fold(
        `yes yep yeah yup sure right exactly correct absolutely definitely indeed ok okay oui ouais voila
        exactement exact absolument carrement si claro exacto correcto vale ja genau richtig stimmt jawohl
        esatto certo giusto sim isso certo claro tak dokladnie zgadza klopt precies inderdaad evet aynen
        dogru да ага именно верно точно конечно ya iya betul benar tepat vang dung 네 네네 예 응 맞아요 맞아
        맞습니다 그래요 हाँ हां जी सही बिल्कुल نعم أجل اجل صحيح تماما بالضبط طبعا بله آره اره درسته دقیقا
        ہاں ہاںجی جی بالکل درست`
    ).match(/[\p{L}\p{M}\p{N}]+/gu)
)
const around = new Set(
    fold(
        `ah oh mh hm eh ben bah that s it is that's c est ca cest tout a fait bien sur parfaitement
        merci thanks thank you please so of course es eso es asi das ist es e cosi e isso mesmo dat is
        to to jest это так و هو این همینه ye hai yahi है यही बात ہے یہی tam oyle itu memang the la le`
    ).match(/[\p{L}\p{M}\p{N}]+/gu)
)
/** What people write when they only mean that they read. */
const heard = new Set(
    fold(
        `got it noted understood roger will do watching on i m im it s all good great perfect
        compris c est ca j ai note bien recu entendu je surveille m en occupe d accord ca marche parfait super tres
        entendido anotado apuntado lo tengo de acuerdo perfecto estoy atento vigilo me ocupo queda
        verstanden notiert ist alles klar gut in ordnung perfekt ich kummere mich darum behalte im blick das
        capito annotato ricevuto va bene d accordo perfetto ho ci penso io
        entendi anotei percebido combinado perfeito esta bem fico atento de olho
        begrepen genoteerd goed prima akkoord duidelijk ik hou in de gaten
        zrozumialem zrozumialam rozumiem zanotowane jasne dobrze swietnie
        понял поняла понятно принято записал записала хорошо отлично слежу
        mengerti dicatat baik siap oke sudah saya
        anladim tamam not aldim peki takipteyim
        hieu roi da ghi nhan toi duoc
        알겠습니다 알겠어요 확인했습니다 메모했습니다 네
        समझ गया गई ठीक है नोट कर लिया मैंने मैं
        مفهوم فهمت حسنا تم التسجيل وصل علم سجلت ذلك
        متوجه شدم باشه یادداشت شد فهمیدم حتما
        سمجھ گیا گئی ٹھیک نوٹ کر لیا میں نے`
    ).match(/[\p{L}\p{M}\p{N}]+/gu)
)
/** Among those, the words that say it was noted, and nothing else. */
const noted = new Set(
    fold(
        `noted understood roger got compris note bien recu entendu entendido anotado apuntado verstanden
        notiert capito annotato ricevuto entendi anotei anotado begrepen genoteerd zrozumialem zrozumialam
        zanotowane понял поняла понятно принято записал записала mengerti dicatat anladim hieu
        مفهوم فهمت علم سجلت فهمیدم متوجه`
    ).match(/[\p{L}\p{M}\p{N}]+/gu)
)
const unspacedHeard =
    /^(?:了解|承知|承りました|わかりました|分かりました|かしこまりました|メモしました|明白|收到|知道|记下|好的?|รับทราบ|เข้าใจ|จดไว้)(?:です|しました|いたしました|了|啦|แล้ว|ครับ|ค่ะ|คะ)*$/u
const unspacedYes =
    /^(?:はい|うん|ええ|そう|そうです|その通りです?|そのとおりです?|是|是的|对|對|对的|嗯|没错|沒錯|好的?|ใช่|ใช่แล้ว|ถูกต้อง)(?:ね|よ|です|ครับ|ค่ะ|คะ|啊|呀)*$/u

const either =
    /(?:^|\s)(?:or|ou|oder|lub|albo|или|veya|yoksa|atau|hoặc|या|أو|أم|یا)(?=\s)|それとも|または|还是|還是|或者|หรือ|아니면|또는/iu
/* cspell:enable */

/** Whether these words only say yes. */
export function saysYes(quote: string): boolean {
    const written = /[\p{L}\p{M}\p{N}]+/gu
    if (unspaced.test(quote))
        return (quote.normalize('NFKC').match(written) ?? []).every(word => unspacedYes.test(word))
    const said = fold(quote).match(written) ?? []
    if (said.length > 8) return false
    return said.some(word => yes.has(word)) && said.every(word => yes.has(word) || around.has(word))
}

/** Whether these words only say that something was noted. */
export function takesNote(text: string): boolean {
    const written = /[\p{L}\p{M}\p{N}]+/gu
    if (unspaced.test(text)) {
        const said = text.normalize('NFKC').match(written) ?? []
        return said.length > 0 && said.every(word => unspacedHeard.test(word))
    }
    const said = fold(text).match(written) ?? []
    return (
        said.length <= 5 &&
        said.some(word => noted.has(word)) &&
        said.every(word => heard.has(word) || around.has(word))
    )
}

/** Whether a message only says that the other one was read: a sign does that better. */
export function onlyAcknowledges(text: string): boolean {
    const written = /[\p{L}\p{M}\p{N}]+/gu
    if (/[?？؟\d]/u.test(text)) return false
    if (unspaced.test(text)) {
        const said = text.normalize('NFKC').match(written) ?? []
        return said.every(word => unspacedHeard.test(word) || unspacedYes.test(word))
    }
    const said = fold(text).match(written) ?? []
    return (
        said.length > 0 &&
        said.length <= 7 &&
        said.every(word => heard.has(word) || yes.has(word) || around.has(word))
    )
}

/**
 * What a yes to this text would answer: its question with the sentence before it, which often holds
 * the matter ("So it is for gardeners. Is that right?"). Null when it asks several things or offers
 * a choice: a yes then says nothing.
 */
export function onlyQuestion(text: string): string | null {
    const sentences = text
        .split(/(?<=[.!…])\s+|(?<=[?？؟。！])\s*|\n+/u)
        .map(sentence => sentence.trim())
        .filter(sentence => sentence !== '')
    const asked = sentences.flatMap((sentence, index) => (/[?？؟]$/u.test(sentence) ? [index] : []))
    if (asked.length !== 1 || either.test(sentences[asked[0]!]!)) return null
    return sentences.slice(Math.max(0, asked[0]! - 1), asked[0]! + 1).join(' ')
}

/** Whether a quote is enough to recognize the same words in another message. */
export const tellsApart = (quote: string) =>
    unspaced.test(quote) ? quote.trim().length >= 8 : words(quote).length >= 4

/** Names, as far as capitals show them: not the first word of a sentence. */
const names = (text: string) =>
    [...text.matchAll(/(?<=[^.!?:\s]\s+["“«(]?)\p{Lu}[\p{L}\p{N}]+/gu)].map(match => match[0])

/** Whether a shorter text only says what the texts it stands for said. */
export function saysOnly(text: string, sources: readonly string[]): boolean {
    const known = new Set(sources.flatMap(source => [...parts(source)]))
    const said = [...parts(text)]
    const numbers = (value: Iterable<string>) => [...value].filter(part => /\d/.test(part))
    return (
        said.length > 0 &&
        said.filter(part => known.has(part)).length >= said.length * 0.7 &&
        numbers(said).every(part => known.has(part)) &&
        numbers(known).every(part => said.includes(part)) &&
        sources.flatMap(names).every(name => containsTerm(text, name))
    )
}

/** Whether a name is the one of somebody here, whole or as a part of their name or handle. */
export function namesSomebody(name: string, people: readonly string[]): boolean {
    const wanted = words(name).join('')
    return (
        wanted !== '' &&
        people.some(person => {
            const held = words(person)
            return (
                held.join('') === wanted ||
                held.some(
                    word => word === wanted || (wanted.length >= 4 && word.startsWith(wanted))
                )
            )
        })
    )
}

export const sameStatement = (left: string, right: string) =>
    words(left).join(' ') === words(right).join(' ')

/** What a memory section is made of cannot open or close a section of the prompt. */
export const plain = (text: string) =>
    normalizeAssistantMemoryText(text).replace(/<(?=\s*\/?\s*[a-z_]+)/gi, '&lt;')

/** At most `length` characters, cut at a word. */
export function shorten(text: string, length: number): string {
    const characters = [...text]
    if (characters.length <= length) return text
    const cut = characters.slice(0, length - 1).join('')
    return `${cut.replace(/\s+\S*$/u, '') || cut}…`
}

export interface SubjectTerm {
    readonly term: string
    /** Match the words that start with it; a number is matched whole. */
    readonly prefix: boolean
}

/** What to look for in the past, from the subject at hand: its words, names and numbers. */
export function subjectTerms(subject: string): SubjectTerm[] {
    const found = new Map<string, SubjectTerm>()
    for (const word of searchTextTerms(subject)) {
        const number = /\d/.test(word)
        if (!number && word.length < 3 && !unspaced.test(word)) continue
        const term = number ? word : stem(word)
        found.set(term, { term, prefix: !number && word.length >= 4 })
    }
    return [...found.values()].slice(0, 40)
}

const day = 86_400_000
let monthNames: ReadonlyMap<string, number> | undefined

/** Every way the languages of Postdot name a month. */
function months(): ReadonlyMap<string, number> {
    if (monthNames !== undefined) return monthNames
    const names = new Map<string, number>()
    const languages = 'en fr es de it pt nl pl ja zh ko id ru tr vi th hi ar fa ur'.split(' ')
    for (const language of languages)
        for (const month of ['long', 'short'] as const) {
            const format = new Intl.DateTimeFormat(`${language}-u-ca-gregory`, {
                day: 'numeric',
                month,
                timeZone: 'UTC',
            })
            for (let index = 0; index < 12; index++) {
                const part = format
                    .formatToParts(Date.UTC(2026, index, 15))
                    .find(item => item.type === 'month')?.value
                const name = part === undefined ? '' : fold(part).replace(/[.\s]/g, '')
                if (name.length >= 3 && !/\d/.test(name) && !names.has(name)) names.set(name, index)
            }
        }
    monthNames = names
    return names
}

/** The days a text names, `YYYY-MM-DD`. Without a year, the last one that has passed. */
export function daysNamed(text: string, now: number): string[] {
    const found = new Set<string>()
    const add = (year: number | null, month: number, date: number) => {
        const thisYear = new Date(now).getUTCFullYear()
        let start = Date.UTC(year ?? thisYear, month, date)
        if (year === null && start > now + day) start = Date.UTC(thisYear - 1, month, date)
        const read = new Date(start)
        if (read.getUTCMonth() === month && read.getUTCDate() === date)
            found.add(read.toISOString().slice(0, 10))
    }
    for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g))
        add(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    for (const match of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/g))
        add(
            match[3] === undefined ? null : Number(match[3]),
            Number(match[2]) - 1,
            Number(match[1])
        )
    const said = words(text)
    for (const [index, word] of said.entries()) {
        const month = months().get(word)
        if (month === undefined) continue
        const date = [said[index - 1], said[index - 2], said[index + 1]].find(
            near => near !== undefined && /^\d{1,2}(?:er|st|nd|rd|th)?$/.test(near)
        )
        const year = [said[index + 1], said[index + 2]].find(
            near => near !== undefined && /^(?:19|20)\d{2}$/.test(near)
        )
        if (date !== undefined)
            add(year === undefined ? null : Number(year), month, Number.parseInt(date, 10))
    }
    return [...found]
}
