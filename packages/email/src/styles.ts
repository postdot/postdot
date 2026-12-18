// cspell:ignore Geeza Naskh Vazirmatn
import type { CSSProperties } from 'react'

/**
 * The stack every mail client has, for the prose a reader scans rather than reads.
 */
export const emailLatinSansStack = 'Arial, Helvetica, sans-serif'

/**
 * Arabic UI faces, in the order a reader's machine is likely to carry them: Segoe UI and Tahoma on
 * Windows, Geeza Pro and SF Arabic on Apple, Noto on Android, Gmail and Linux. A bare Arial carries
 * no Arabic, so the fallback would be whatever ornament the client happens to own (#491).
 */
export const emailArabicStack =
    "'Segoe UI', Tahoma, 'Geeza Pro', 'SF Arabic', 'Noto Sans Arabic', 'Noto Naskh Arabic', Arial, sans-serif"

/**
 * Persian readers get Vazirmatn first, the face Persian interfaces are usually set in, then Tahoma,
 * which carries Persian glyphs on every Windows install.
 */
export const emailPersianStack =
    "Vazirmatn, Tahoma, 'Segoe UI', 'Geeza Pro', 'SF Arabic', 'Noto Sans Arabic', 'Noto Naskh Arabic', Arial, sans-serif"

/** The brand stack: the webfont when a client loads it, the system sans stack otherwise. */
export const emailBrandStack = "'Recursive Variable', Arial, Helvetica, sans-serif"

const rightToLeftPersonalLocales = new Set(['ar', 'fa', 'ur'])

/** The language part of a tag such as `ar-EG`, so a regional variant picks the same faces. */
function languageOf(lang: string | undefined): string {
    return (lang ?? 'en').toLowerCase().split('-')[0] ?? 'en'
}

/**
 * The faces the layout's title and wordmark use. A right-to-left email names an Arabic or Persian
 * stack, because the prose inside it is written in those scripts; every other language keeps the
 * brand stack.
 */
export function emailFontFamily(lang?: string): string {
    const language = languageOf(lang)
    if (language === 'fa') return emailPersianStack
    if (rightToLeftPersonalLocales.has(language)) return emailArabicStack
    return emailBrandStack
}

/**
 * The faces prose and chrome use: a right-to-left email names an Arabic or Persian stack, every
 * other language takes the plain system sans stack, never the webfont a client cannot load.
 */
export function emailSansFontFamily(lang?: string): string {
    const language = languageOf(lang)
    if (language === 'fa') return emailPersianStack
    if (rightToLeftPersonalLocales.has(language)) return emailArabicStack
    return emailLatinSansStack
}

export const emailStyles = {
    body: {
        margin: 0,
        backgroundColor: '#f4f3f0',
        color: '#181716',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
    } satisfies CSSProperties,
    container: {
        maxWidth: '600px',
        margin: '40px auto',
        padding: '0 24px',
    } satisfies CSSProperties,
    panel: {
        backgroundColor: '#fefdfc',
        borderRadius: '6px',
        boxShadow:
            '0 2px 4px rgba(24, 24, 27, 0.04), 0 1px 2px rgba(24, 24, 27, 0.05), 0 0 1px rgba(24, 24, 27, 0.06)',
        overflow: 'hidden',
    } satisfies CSSProperties,
    brandHeader: {
        padding: '28px 32px 0',
    } satisfies CSSProperties,
    brandLogoCell: {
        padding: 0,
        verticalAlign: 'middle',
        width: '30px',
    } satisfies CSSProperties,
    brandWordmarkCell: {
        padding: '0 0 0 10px',
        verticalAlign: 'middle',
    } satisfies CSSProperties,
    brandWordmark: {
        margin: 0,
        color: '#181716',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '18px',
        fontWeight: 600,
        letterSpacing: '-0.04em',
        lineHeight: '22px',
    } satisfies CSSProperties,
    content: {
        padding: '34px 32px 32px',
    } satisfies CSSProperties,
    title: {
        margin: '0 0 22px',
        color: '#181716',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '28px',
        fontWeight: 600,
        letterSpacing: '-0.04em',
        lineHeight: '32px',
    } satisfies CSSProperties,
    text: {
        margin: '0 0 16px',
        color: '#414047',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '15px',
        lineHeight: '23px',
    } satisfies CSSProperties,
    mutedText: {
        margin: '0 0 16px',
        color: '#6d6e75',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '14px',
        lineHeight: '20px',
    } satisfies CSSProperties,
    action: {
        margin: '24px 0 24px',
    } satisfies CSSProperties,
    button: {
        backgroundColor: '#426bce',
        borderRadius: '6px',
        color: '#ffffff',
        display: 'inline-block',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '14px',
        fontWeight: 600,
        lineHeight: '20px',
        padding: '11px 16px',
        textDecoration: 'none',
    } satisfies CSSProperties,
    fallback: {
        margin: '0 0 16px',
        color: '#6d6e75',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '13px',
        lineHeight: '19px',
        overflowWrap: 'anywhere',
    } satisfies CSSProperties,
    link: {
        color: '#315fbf',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        textDecoration: 'underline',
    } satisfies CSSProperties,
    notice: {
        margin: '22px 0 0',
        color: '#5f6067',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '13px',
        lineHeight: '19px',
    } satisfies CSSProperties,
    footer: {
        margin: '18px 0 0',
        color: '#6d6e75',
        fontFamily: "'Recursive Variable', Arial, Helvetica, sans-serif",
        fontSize: '12px',
        lineHeight: '18px',
        textAlign: 'center',
    } satisfies CSSProperties,
} as const
