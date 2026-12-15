import type { MessageKey, MobileLocale } from './i18n'
import type { ThemePreference } from './state'

export interface LanguageOption {
    readonly value: MobileLocale
    readonly label: string
}

/**
 * Language choices in their own names, in the Studio order. One ordered list
 * feeds every picker (Connect sheet, Settings sheet), so adding a locale here
 * is the only change a new language needs.
 */
export const languageOptions: readonly LanguageOption[] = [
    { value: 'en', label: 'English' },
    { value: 'fr', label: 'Français' },
    { value: 'de', label: 'Deutsch' },
    { value: 'es', label: 'Español' },
    { value: 'it', label: 'Italiano' },
    { value: 'pt', label: 'Português' },
    { value: 'pt-pt', label: 'Português (Portugal)' },
    { value: 'nl', label: 'Nederlands' },
    { value: 'pl', label: 'Polski' },
    { value: 'ja', label: '日本語' },
    { value: 'zh', label: '简体中文' },
    { value: 'ko', label: '한국어' },
    { value: 'id', label: 'Bahasa Indonesia' },
    { value: 'ru', label: 'Русский' },
    { value: 'tr', label: 'Türkçe' },
    { value: 'vi', label: 'Tiếng Việt' },
    { value: 'th', label: 'ไทย' },
    { value: 'hi', label: 'हिन्दी' },
    { value: 'ar', label: 'العربية' },
    { value: 'fa', label: 'فارسی' },
    { value: 'ur', label: 'اردو' },
]

export function languageNameFor(locale: MobileLocale): string {
    return languageOptions.find(option => option.value === locale)?.label ?? 'English'
}

export const appearanceValues: readonly ThemePreference[] = ['system', 'light', 'dark']

const appearanceMessageKeys = {
    system: 'theme_system',
    light: 'theme_light',
    dark: 'theme_dark',
} as const satisfies Record<ThemePreference, MessageKey>

export function appearanceLabelKey(value: ThemePreference): MessageKey {
    return appearanceMessageKeys[value]
}
