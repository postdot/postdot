import type { MessageKey, MobileLocale } from './i18n'
import type { ThemePreference } from './state'

export interface LanguageOption {
    readonly value: MobileLocale
    readonly label: string
}

/**
 * Language choices in their own names. One ordered list feeds every
 * picker (Connect sheet, Settings sheet), so adding a locale here is
 * the only change a new language needs.
 */
export const languageOptions: readonly LanguageOption[] = [
    { value: 'en', label: 'English' },
    { value: 'fr', label: 'Français' },
    { value: 'de', label: 'Deutsch' },
    { value: 'es', label: 'Español' },
    { value: 'it', label: 'Italiano' },
    { value: 'pt', label: 'Português' },
    { value: 'nl', label: 'Nederlands' },
    { value: 'pl', label: 'Polski' },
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
