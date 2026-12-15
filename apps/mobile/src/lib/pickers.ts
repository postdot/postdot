import type { MessageKey, MobileLocale } from './i18n'
import type { ThemePreference } from './state'

export interface LanguageOption {
    readonly value: MobileLocale
    readonly label: string
    /**
     * The country mark drawn beside the name. It is decoration for a sighted
     * reader: the accessible name of the row stays the language's own name,
     * so a screen reader never announces a country before a language.
     */
    readonly flag: string
}

/**
 * Language choices in their own names, in the Studio order, each with the
 * country its readers expect beside it. One ordered list feeds every picker
 * (Connect sheet, Settings sheet), so adding a locale here is the only
 * change a new language needs.
 */
export const languageOptions: readonly LanguageOption[] = [
    { value: 'en', label: 'English', flag: '🇬🇧' },
    { value: 'fr', label: 'Français', flag: '🇫🇷' },
    { value: 'de', label: 'Deutsch', flag: '🇩🇪' },
    { value: 'es', label: 'Español', flag: '🇪🇸' },
    { value: 'it', label: 'Italiano', flag: '🇮🇹' },
    { value: 'pt', label: 'Português', flag: '🇧🇷' },
    { value: 'pt-pt', label: 'Português (Portugal)', flag: '🇵🇹' },
    { value: 'nl', label: 'Nederlands', flag: '🇳🇱' },
    { value: 'pl', label: 'Polski', flag: '🇵🇱' },
    { value: 'ja', label: '日本語', flag: '🇯🇵' },
    { value: 'zh', label: '简体中文', flag: '🇨🇳' },
    { value: 'ko', label: '한국어', flag: '🇰🇷' },
    { value: 'id', label: 'Bahasa Indonesia', flag: '🇮🇩' },
    { value: 'ru', label: 'Русский', flag: '🇷🇺' },
    { value: 'tr', label: 'Türkçe', flag: '🇹🇷' },
    { value: 'vi', label: 'Tiếng Việt', flag: '🇻🇳' },
    { value: 'th', label: 'ไทย', flag: '🇹🇭' },
    { value: 'hi', label: 'हिन्दी', flag: '🇮🇳' },
    { value: 'ar', label: 'العربية', flag: '🇸🇦' },
    { value: 'fa', label: 'فارسی', flag: '🇮🇷' },
    { value: 'ur', label: 'اردو', flag: '🇵🇰' },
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
