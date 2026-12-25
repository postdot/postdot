// Design tokens mirror DESIGN.md and packages/ui/src/styles/globals.css
// (Studio): the same roles and the same values, one per line. Ink on
// paper in light mode, paper on ink in dark mode. Primary action fills
// stay neutral; blue is only for links and selection. What waits for a person
// is written in ink, with apple green as its one bright mark. State colours stay whatever the contract wording below
// gives them, never a decorative tint.
import type { MobileLocale } from './i18n'

/** The main places of the app that have a colour of their own, the same as in the web app. */
export type Destination =
    | 'overview'
    | 'planning'
    | 'ideas'
    | 'inbox'
    | 'performance'
    | 'channels'
    | 'media'
    | 'automations'

export interface MobileTheme {
    /** Page surface. */
    readonly background: string
    /** Raised container: rows, sheets, grouped settings. */
    readonly surface: string
    /** Inset fill: fields, tracks, unselected chips. */
    readonly recessed: string
    /** Selected neutral control fill. */
    readonly selected: string
    /** Hairline edge between two adjacent surfaces. */
    readonly border: string
    /** Foreground text. */
    readonly ink: string
    /** Secondary text: metadata, section labels, inactive tabs. */
    readonly muted: string
    /** Neutral primary action fill. */
    readonly action: string
    /** Text and glyphs drawn on `action`. */
    readonly actionInk: string
    /** Links, selection rings, the selected day. */
    readonly accent: string
    /** Failed work and validation errors. */
    readonly danger: string
    /** Work waiting on a person: ink, never orange. */
    readonly attention: string
    /** The one bright mark, sparingly: a dot, a counter, the badge of a post that waits. */
    readonly highlight: string
    /** Words on `highlight`, which is never the colour of a word itself. */
    readonly highlightInk: string
    /** The thin ring around a dot, which light surfaces need. */
    readonly highlightRing: string
    /** What the logo holds, and its quiet companion. */
    readonly gestureAccent: string
    readonly gestureSoft: string
    /** Work in flight. */
    readonly queued: string
    /** Delivered work. */
    readonly published: string
    /** Unscheduled work. */
    readonly draft: string
    /** A day with posts: Planning's blue on a raised surface. */
    readonly plannedDay: string
    /** Icon colours only; labels stay ink or muted. */
    readonly destinations: Readonly<Record<Destination, string>>
}

export const lightTheme: MobileTheme = {
    background: '#f4f4f4',
    surface: '#ffffff',
    recessed: '#ededed',
    selected: '#e4e4e4',
    border: '#e2e2e2',
    ink: '#1c1c1c',
    muted: '#666666',
    action: '#1c1c1c',
    actionInk: '#ffffff',
    accent: '#2457d6',
    danger: '#c62828',
    attention: '#1c1c1c',
    highlight: '#a6dc2f',
    highlightInk: '#16210a',
    highlightRing: '#1c1c1c',
    gestureAccent: '#2457d6',
    gestureSoft: '#9aa3b8',
    queued: '#2e6b7a',
    published: '#1e7d46',
    draft: '#6d6d64',
    plannedDay: '#e2e9fa',
    destinations: {
        overview: '#5b6785',
        planning: '#2457d6',
        ideas: '#a07400',
        inbox: '#c0316b',
        performance: '#0b7d68',
        channels: '#6c4bc4',
        media: '#127a9b',
        automations: '#4f7a12',
    },
}

export const darkTheme: MobileTheme = {
    background: '#171717',
    surface: '#202020',
    recessed: '#252525',
    selected: '#323232',
    border: '#2e2e2e',
    ink: '#f4f4f4',
    muted: '#aaaaaa',
    action: '#f4f4f4',
    actionInk: '#1c1c1c',
    accent: '#94b5ff',
    danger: '#f2857f',
    attention: '#f4f4f4',
    highlight: '#b7ea4e',
    highlightInk: '#16210a',
    highlightRing: '#171717',
    gestureAccent: '#5b8bff',
    gestureSoft: '#8b93a8',
    queued: '#8fd0dd',
    published: '#7fd6a4',
    draft: '#b8b8ae',
    plannedDay: '#343a47',
    destinations: {
        overview: '#a9b3c9',
        planning: '#94b5ff',
        ideas: '#f0c64a',
        inbox: '#ff8ab4',
        performance: '#5fd3b8',
        channels: '#b89dff',
        media: '#6cc9e8',
        automations: '#aed25a',
    },
}

/**
 * Three steps, no exceptions. `RADIUS_SM` is the working radius for
 * anything that groups content inside a surface: avatars, thumbnails,
 * inputs, chips, segmented controls, icon buttons, counter badges and the
 * selected calendar day. `RADIUS_MD` is reserved for a primary action fill
 * and for a grouped settings container. `RADIUS_SHEET` belongs to the top
 * corners of the bottom sheet and nowhere else. Nothing in the app is a
 * capsule: a 999 px pill reads as generic mobile chrome, not as Postdot.
 */
export const RADIUS_SM = 4
export const RADIUS_MD = 6
export const RADIUS_SHEET = 12

/** Weights the app uses; each ships as a static instance (see App.tsx). */
export type FontWeight = 400 | 500 | 600 | 700

const fontByWeight: Record<FontWeight, string> = {
    400: 'HostGrotesk',
    500: 'HostGroteskMedium',
    600: 'HostGroteskSemiBold',
    700: 'HostGroteskBold',
}

const notoSansArabicByWeight: Record<FontWeight, string> = {
    400: 'NotoSansArabic',
    500: 'NotoSansArabicMedium',
    600: 'NotoSansArabicSemiBold',
    700: 'NotoSansArabicBold',
}

const vazirmatnByWeight: Record<FontWeight, string> = {
    400: 'Vazirmatn',
    500: 'VazirmatnMedium',
    600: 'VazirmatnSemiBold',
    700: 'VazirmatnBold',
}

/**
 * Family registered for a weight. Native cannot vary a custom font, so the
 * weight selects the static instance instead of a `fontWeight` property.
 * Arabic-script locales take the bundled script faces Studio ships (Noto
 * Sans Arabic for ar and ur, Vazirmatn for fa, #491), never the platform
 * fallback; every other locale keeps Host Grotesk.
 */
export function fontFor(weight: FontWeight = 400, locale?: MobileLocale): string {
    if (locale === 'ar' || locale === 'ur') return notoSansArabicByWeight[weight]
    if (locale === 'fa') return vazirmatnByWeight[weight]
    return fontByWeight[weight]
}
