import type { MobileLocale } from './i18n'
import { pluralCategory } from './plural'
import ar from './studio-messages/ar.json'
import de from './studio-messages/de.json'
import en from './studio-messages/en.json'
import es from './studio-messages/es.json'
import fa from './studio-messages/fa.json'
import fr from './studio-messages/fr.json'
import hi from './studio-messages/hi.json'
import id from './studio-messages/id.json'
import it from './studio-messages/it.json'
import ja from './studio-messages/ja.json'
import ko from './studio-messages/ko.json'
import nl from './studio-messages/nl.json'
import pl from './studio-messages/pl.json'
import ptPt from './studio-messages/pt-pt.json'
import pt from './studio-messages/pt.json'
import ru from './studio-messages/ru.json'
import th from './studio-messages/th.json'
import tr from './studio-messages/tr.json'
import ur from './studio-messages/ur.json'
import vi from './studio-messages/vi.json'
import zh from './studio-messages/zh.json'

/** Studio's own words. `scripts/mobile-messages.ts` copies the ones the app calls. */
export type StudioMessageKey = keyof typeof en

export type StudioMessageParams = Readonly<Record<string, string | number>>

/** What `useApp().say` is, for the words worked out outside a component. */
export type Say = (key: StudioMessageKey, params?: StudioMessageParams) => string

type SharedMessage =
    | string
    | { readonly by: string; readonly forms: Readonly<Record<string, string | undefined>> }

const catalogs: Record<MobileLocale, Readonly<Record<string, SharedMessage>>> = {
    ar,
    de,
    en,
    es,
    fa,
    fr,
    hi,
    id,
    it,
    ja,
    ko,
    nl,
    pl,
    pt,
    'pt-pt': ptPt,
    ru,
    th,
    tr,
    ur,
    vi,
    zh,
}

/** Names a message of Studio in a table, where the call to `say` is somewhere else. */
export function studioKey(key: StudioMessageKey): StudioMessageKey {
    return key
}

/** French sets a space before ":", "?" or "»", and a line must not start with one. */
const withFixedSpaces = (text: string) =>
    text.replace(/ (?=[:;!?»%€])/gu, '\u00a0').replace(/« /gu, '«\u00a0')

/** Fills one message. A number is written in the digits of the language by `formatNumber`. */
export function studioMessage(
    locale: MobileLocale,
    key: StudioMessageKey,
    params: StudioMessageParams,
    formatNumber: (value: number) => string
): string {
    const message = catalogs[locale][key] ?? catalogs.en[key]
    if (message === undefined) return key
    let text: string
    if (typeof message === 'string') text = message
    else {
        const form = pluralCategory(locale, Number(params[message.by] ?? 0))
        text = message.forms[form] ?? message.forms.other ?? ''
    }
    const said = text.replace(/\{(\w+)\}/g, (whole, name: string) => {
        const value = params[name]
        if (value === undefined) return whole
        return typeof value === 'number' ? formatNumber(value) : value
    })
    return locale === 'fr' ? withFixedSpaces(said) : said
}
