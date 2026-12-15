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

/**
 * Languages are named in their own language and never translated. A decorative country flag
 * sits beside the name since the owner decision of 2026-12-15 (ADR-103).
 */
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

/** The flag is decorative: a language keeps its native name as its accessible name (ADR-103). */
export const languageFlags: Record<Locale, string> = {
    en: '🇬🇧',
    fr: '🇫🇷',
    es: '🇪🇸',
    de: '🇩🇪',
    it: '🇮🇹',
    pt: '🇧🇷',
    nl: '🇳🇱',
    pl: '🇵🇱',
    ja: '🇯🇵',
    zh: '🇨🇳',
    ko: '🇰🇷',
    id: '🇮🇩',
    ru: '🇷🇺',
    tr: '🇹🇷',
    vi: '🇻🇳',
    th: '🇹🇭',
    hi: '🇮🇳',
    'pt-pt': '🇵🇹',
    ar: '🇸🇦',
    fa: '🇮🇷',
    ur: '🇵🇰',
}

/** The flag beside a language name. Both Studio selectors render this, so they stay identical. */
export function LanguageLabel({ locale }: { readonly locale: Locale }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="shrink-0">
                {languageFlags[locale]}
            </span>
            <span className="truncate">{languageLabels[locale]()}</span>
        </span>
    )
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
                <SelectValue>
                    <LanguageLabel locale={locale} />
                </SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
                {locales.map(language => (
                    <SelectItem key={language} value={language}>
                        <LanguageLabel locale={language} />
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
