// cspell:words Português Nederlands Polski Bahasa Türkçe Tiếng Việt हिन्दी Русский العربية فارسی اردو
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { type Locale, locales } from '@/paraglide/runtime.js'

/** Languages are named in their own language, never by a flag and never translated (ADR-103). */
const nativeLanguageNames: Record<Locale, string> = {
    en: 'English',
    fr: 'Français',
    es: 'Español',
    de: 'Deutsch',
    it: 'Italiano',
    pt: 'Português',
    nl: 'Nederlands',
    pl: 'Polski',
    ja: '日本語',
    zh: '简体中文',
    ko: '한국어',
    id: 'Bahasa Indonesia',
    ru: 'Русский',
    tr: 'Türkçe',
    vi: 'Tiếng Việt',
    th: 'ไทย',
    hi: 'हिन्दी',
    'pt-pt': 'Português (Portugal)',
    ar: 'العربية',
    fa: 'فارسی',
    ur: 'اردو',
}

export const languageLabels: Record<Locale, () => string> = {
    en: () => nativeLanguageNames.en,
    fr: () => nativeLanguageNames.fr,
    es: () => nativeLanguageNames.es,
    de: () => nativeLanguageNames.de,
    it: () => nativeLanguageNames.it,
    pt: () => nativeLanguageNames.pt,
    nl: () => nativeLanguageNames.nl,
    pl: () => nativeLanguageNames.pl,
    ja: () => nativeLanguageNames.ja,
    zh: () => nativeLanguageNames.zh,
    ko: () => nativeLanguageNames.ko,
    id: () => nativeLanguageNames.id,
    ru: () => nativeLanguageNames.ru,
    tr: () => nativeLanguageNames.tr,
    vi: () => nativeLanguageNames.vi,
    th: () => nativeLanguageNames.th,
    hi: () => nativeLanguageNames.hi,
    'pt-pt': () => nativeLanguageNames['pt-pt'],
    ar: () => nativeLanguageNames.ar,
    fa: () => nativeLanguageNames.fa,
    ur: () => nativeLanguageNames.ur,
}

export function isLocale(value: unknown): value is Locale {
    return typeof value === 'string' && locales.includes(value as Locale)
}

export function LanguageSelect({ id }: { readonly id?: string }) {
    const { locale, setLocale } = useLanguage()

    return (
        <Select
            value={locale}
            onValueChange={value => {
                if (isLocale(value) && value !== locale) void setLocale(value)
            }}>
            <SelectTrigger
                aria-label={m.language_menu_label()}
                className="w-44"
                data-slot="language-select"
                id={id}>
                <SelectValue>{languageLabels[locale]()}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
                {locales.map(language => (
                    <SelectItem key={language} value={language}>
                        {languageLabels[language]()}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
