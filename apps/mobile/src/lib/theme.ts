// Design tokens mirror DESIGN.md and packages/ui/src/styles/globals.css.
// Buttons, fields and panels use 3 px corners. Primary actions stay neutral;
// blue is only for links and selection. Attention is a warm orange.
export interface MobileTheme {
    readonly background: string
    readonly raised: string
    readonly foreground: string
    readonly mutedForeground: string
    readonly border: string
    readonly sidebar: string
    readonly recessed: string
    readonly selected: string
    readonly action: string
    readonly actionForeground: string
    readonly link: string
    readonly destructive: string
    readonly attention: string
    readonly queued: string
    readonly published: string
    readonly failed: string
    readonly draft: string
}

export const lightTheme: MobileTheme = {
    background: '#f4f4f4',
    raised: '#ffffff',
    foreground: '#1c1c1c',
    mutedForeground: '#6b6b6b',
    border: '#e2e2e2',
    sidebar: '#eaeaea',
    recessed: '#ededed',
    selected: '#e4e4e4',
    action: '#1c1c1c',
    actionForeground: '#ffffff',
    link: '#2457d6',
    destructive: '#c62828',
    attention: '#b35c12',
    queued: '#2e6b7a',
    published: '#1e7d46',
    failed: '#c62828',
    draft: '#6d6d64',
}

export const darkTheme: MobileTheme = {
    background: '#171717',
    raised: '#202020',
    foreground: '#f4f4f4',
    mutedForeground: '#aaaaaa',
    border: '#2e2e2e',
    sidebar: '#101010',
    recessed: '#252525',
    selected: '#323232',
    action: '#f4f4f4',
    actionForeground: '#171717',
    link: '#94b5ff',
    destructive: '#f2857f',
    attention: '#f0b26b',
    queued: '#8fd0dd',
    published: '#7fd6a4',
    failed: '#f2857f',
    draft: '#b8b8ae',
}

export const radius = 3

/** Weights the app uses; each ships as a static instance (see App.tsx). */
export type FontWeight = 400 | 500 | 600 | 700

const fontByWeight: Record<FontWeight, string> = {
    400: 'HostGrotesk',
    500: 'HostGroteskMedium',
    600: 'HostGroteskSemiBold',
    700: 'HostGroteskBold',
}

/**
 * Family registered for a weight. Native cannot vary a custom font, so the
 * weight selects the static instance instead of a `fontWeight` property.
 */
export function fontFor(weight: FontWeight = 400): string {
    return fontByWeight[weight]
}
