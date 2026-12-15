// cspell:words Português Nederlands Polski Bahasa Türkçe Tiếng Việt हिन्दी Русский العربية فارسی اردو
import brFlag from '@iconify-icons/flag/br-4x3'
import cnFlag from '@iconify-icons/flag/cn-4x3'
import deFlag from '@iconify-icons/flag/de-4x3'
import esFlag from '@iconify-icons/flag/es-4x3'
import frFlag from '@iconify-icons/flag/fr-4x3'
import gbFlag from '@iconify-icons/flag/gb-4x3'
import idFlag from '@iconify-icons/flag/id-4x3'
import inFlag from '@iconify-icons/flag/in-4x3'
import irFlag from '@iconify-icons/flag/ir-4x3'
import itFlag from '@iconify-icons/flag/it-4x3'
import jpFlag from '@iconify-icons/flag/jp-4x3'
import krFlag from '@iconify-icons/flag/kr-4x3'
import nlFlag from '@iconify-icons/flag/nl-4x3'
import pkFlag from '@iconify-icons/flag/pk-4x3'
import plFlag from '@iconify-icons/flag/pl-4x3'
import ptFlag from '@iconify-icons/flag/pt-4x3'
import ruFlag from '@iconify-icons/flag/ru-4x3'
import saFlag from '@iconify-icons/flag/sa-4x3'
import thFlag from '@iconify-icons/flag/th-4x3'
import trFlag from '@iconify-icons/flag/tr-4x3'
import viFlag from '@iconify-icons/flag/vi-4x3'
import { Icon } from '@iconify/react'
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

/**
 * The flag is decorative: a language keeps its native name as its accessible name (ADR-103).
 * Real SVG flags, not emoji: emoji flags render as regional-indicator letters on Windows.
 */
export const languageFlags: Record<Locale, typeof gbFlag> = {
    en: gbFlag,
    fr: frFlag,
    es: esFlag,
    de: deFlag,
    it: itFlag,
    pt: brFlag,
    nl: nlFlag,
    pl: plFlag,
    ja: jpFlag,
    zh: cnFlag,
    ko: krFlag,
    id: idFlag,
    ru: ruFlag,
    tr: trFlag,
    vi: viFlag,
    th: thFlag,
    hi: inFlag,
    'pt-pt': ptFlag,
    ar: saFlag,
    fa: irFlag,
    ur: pkFlag,
}

/** The flag beside a language name. Both Studio selectors render this, so they stay identical. */
export function LanguageLabel({ locale }: { readonly locale: Locale }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <span
                aria-hidden="true"
                className="relative inline-flex h-3 w-4 shrink-0 overflow-hidden rounded-[2px]">
                <Icon icon={languageFlags[locale]} className="h-full w-full" />
                <span className="pointer-events-none absolute inset-0 rounded-[2px] ring-1 ring-inset ring-foreground/15" />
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
