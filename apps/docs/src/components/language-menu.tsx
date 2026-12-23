import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { useId, useState, type MouseEvent } from 'react'

import {
    type DocsLanguage,
    i18n,
    languageNames,
    languageSwitchNavigation,
    localizePath,
    localeFromPathname,
    rememberLocale,
} from '@/lib/i18n'
import { useSiteCopy } from '@/lib/site-copy'

import './language-menu.css'

/** The flag each language is drawn with, at the switcher's 4:3 proportion. */
type FlagCode =
    | 'gb'
    | 'fr'
    | 'es'
    | 'de'
    | 'it'
    | 'br'
    | 'nl'
    | 'pl'
    | 'jp'
    | 'cn'
    | 'kr'
    | 'id'
    | 'ru'
    | 'tr'
    | 'vn'
    | 'th'
    | 'in'
    | 'pt'
    | 'sa'
    | 'ir'
    | 'pk'

const flagOf: Record<DocsLanguage, FlagCode> = {
    en: 'gb',
    fr: 'fr',
    es: 'es',
    de: 'de',
    it: 'it',
    pt: 'br',
    nl: 'nl',
    pl: 'pl',
    ja: 'jp',
    zh: 'cn',
    ko: 'kr',
    id: 'id',
    ru: 'ru',
    tr: 'tr',
    vi: 'vn',
    th: 'th',
    hi: 'in',
    // European Portuguese flies Portugal; `pt` above flies Brazil.
    'pt-pt': 'pt',
    ar: 'sa',
    fa: 'ir',
    ur: 'pk',
}

/**
 * The Union Jack's counterchange, scaled to the 20 × 15 box: four corner
 * triangles that let the red saltire sit off-centre the way the real flag
 * does, instead of running down the diagonals.
 */
const unionJackOffset = 'M10 7.5h10v7.5zv7.5h-10zh-10v-7.5zv-7.5h10z'

/**
 * The twenty-four spokes of the Ashoka Chakra, one line every fifteen
 * degrees from the hub to the rim, in the shared 20 × 15 box.
 */
const ashokaSpokes =
    'M10.35 7.50L12.05 7.50 M10.34 7.59L11.98 8.03 M10.30 7.67L11.78 8.53 M10.25 7.75L11.45 8.95 M10.18 7.80L11.03 9.28 M10.09 7.84L10.53 9.48 M10.00 7.85L10.00 9.55 M9.91 7.84L9.47 9.48 M9.82 7.80L8.98 9.28 M9.75 7.75L8.55 8.95 M9.70 7.67L8.22 8.53 M9.66 7.59L8.02 8.03 M9.65 7.50L7.95 7.50 M9.66 7.41L8.02 6.97 M9.70 7.33L8.22 6.47 M9.75 7.25L8.55 6.05 M9.82 7.20L8.97 5.72 M9.91 7.16L9.47 5.52 M10.00 7.15L10.00 5.45 M10.09 7.16L10.53 5.52 M10.18 7.20L11.03 5.72 M10.25 7.25L11.45 6.05 M10.30 7.33L11.78 6.47 M10.34 7.41L11.98 6.97'

/**
 * Flag artwork in the shared 20 × 15 box, drawn inline so no request is made
 * and the shapes stay sharp at any size. Each flag keeps its own proportions
 * — thirds, quarters, a saltire, a diamond — inside the common rectangle.
 */
function FlagArt({
    flag,
    saltireClipId,
    globeClipId,
}: {
    flag: FlagCode
    saltireClipId: string
    globeClipId: string
}) {
    switch (flag) {
        case 'gb':
            return (
                <>
                    <rect width="20" height="15" fill="#012169" />
                    <path d="M0 0 L20 15 M20 0 L0 15" stroke="#FFFFFF" strokeWidth="3" />
                    <path
                        d="M0 0 L20 15 M20 0 L0 15"
                        stroke="#C8102E"
                        strokeWidth="2"
                        clipPath={`url(#${saltireClipId})`}
                    />
                    <path d="M10 0 L10 15 M0 7.5 L20 7.5" stroke="#FFFFFF" strokeWidth="5" />
                    <path d="M10 0 L10 15 M0 7.5 L20 7.5" stroke="#C8102E" strokeWidth="3" />
                </>
            )
        case 'fr':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <rect width="6.67" height="15" fill="#0055A4" />
                    <rect x="13.33" width="6.67" height="15" fill="#EF4135" />
                </>
            )
        case 'es':
            return (
                <>
                    <rect width="20" height="15" fill="#AA151B" />
                    <rect y="3.75" width="20" height="7.5" fill="#F1BF00" />
                    {/* The arms of Spain, kept to the shield's silhouette. */}
                    <path
                        d="M5 5.7h3v1.85q0 1.5-1.5 1.75Q5 9.05 5 7.55z"
                        fill="#AA151B"
                        stroke="#F1BF00"
                        strokeWidth="0.3"
                    />
                </>
            )
        case 'de':
            return (
                <>
                    <rect width="20" height="15" fill="#000000" />
                    <rect y="5" width="20" height="5" fill="#DD0000" />
                    <rect y="10" width="20" height="5" fill="#FFCE00" />
                </>
            )
        case 'it':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <rect width="6.67" height="15" fill="#009246" />
                    <rect x="13.33" width="6.67" height="15" fill="#CE2B37" />
                </>
            )
        case 'br':
            return (
                <>
                    <rect width="20" height="15" fill="#009739" />
                    <path d="M10 1.5 L18.5 7.5 L10 13.5 L1.5 7.5 Z" fill="#FEDD00" />
                    <g clipPath={`url(#${globeClipId})`}>
                        <circle cx="10" cy="7.5" r="3.4" fill="#012169" />
                        <path
                            d="M6.5 6.5 Q10 9.2 13.6 7.6"
                            fill="none"
                            stroke="#FFFFFF"
                            strokeWidth="1.05"
                        />
                    </g>
                </>
            )
        case 'nl':
            return (
                <>
                    <rect width="20" height="15" fill="#AE1C28" />
                    <rect y="5" width="20" height="5" fill="#FFFFFF" />
                    <rect y="10" width="20" height="5" fill="#21468B" />
                </>
            )
        case 'pl':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <rect y="7.5" width="20" height="7.5" fill="#DC143C" />
                </>
            )
        case 'jp':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <circle cx="10" cy="7.5" r="4.5" fill="#BC002D" />
                </>
            )
        case 'cn':
            return (
                <>
                    <rect width="20" height="15" fill="#DE2910" />
                    <polygon
                        points="4.00,1.40 4.48,2.54 5.71,2.64 4.77,3.45 5.06,4.66 4.00,4.01 2.94,4.66 3.23,3.45 2.29,2.64 3.52,2.54"
                        fill="#FFDE00"
                    />
                    <polygon
                        points="6.80,1.15 6.97,1.56 7.42,1.60 7.08,1.89 7.18,2.33 6.80,2.09 6.42,2.33 6.52,1.89 6.18,1.60 6.63,1.56"
                        fill="#FFDE00"
                    />
                    <polygon
                        points="6.80,2.55 6.97,2.96 7.42,3.00 7.08,3.29 7.18,3.73 6.80,3.49 6.42,3.73 6.52,3.29 6.18,3.00 6.63,2.96"
                        fill="#FFDE00"
                    />
                    <polygon
                        points="6.80,3.95 6.97,4.36 7.42,4.40 7.08,4.69 7.18,5.13 6.80,4.89 6.42,5.13 6.52,4.69 6.18,4.40 6.63,4.36"
                        fill="#FFDE00"
                    />
                    <polygon
                        points="6.80,5.35 6.97,5.76 7.42,5.80 7.08,6.09 7.18,6.53 6.80,6.29 6.42,6.53 6.52,6.09 6.18,5.80 6.63,5.76"
                        fill="#FFDE00"
                    />
                </>
            )
        case 'kr':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <circle cx="10" cy="7.5" r="4" fill="#0047A0" />
                    <path d="M6 7.5a4 4 0 0 1 8 0 2 2 0 0 1-4 0 2 2 0 0 0-4 0z" fill="#CD2E3A" />
                    <g fill="#000000">
                        <rect x="1.2" y="1.8" width="2.4" height="0.7" />
                        <rect x="1.2" y="2.8" width="2.4" height="0.7" />
                        <rect x="1.2" y="3.8" width="2.4" height="0.7" />
                        <rect x="16.4" y="10.5" width="2.4" height="0.7" />
                        <rect x="16.4" y="11.5" width="2.4" height="0.7" />
                        <rect x="16.4" y="12.5" width="2.4" height="0.7" />
                        <rect x="1.2" y="10.5" width="2.4" height="0.7" />
                        <rect x="1.2" y="11.5" width="2.4" height="0.7" />
                        <rect x="1.2" y="12.5" width="2.4" height="0.7" />
                        <rect x="16.4" y="1.8" width="2.4" height="0.7" />
                        <rect x="16.4" y="2.8" width="2.4" height="0.7" />
                        <rect x="16.4" y="3.8" width="2.4" height="0.7" />
                    </g>
                </>
            )
        case 'id':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <rect width="20" height="7.5" fill="#E70011" />
                </>
            )
        case 'ru':
            return (
                <>
                    <rect width="20" height="15" fill="#FFFFFF" />
                    <rect y="5" width="20" height="5" fill="#0039A6" />
                    <rect y="10" width="20" height="5" fill="#D52B1E" />
                </>
            )
        case 'tr':
            return (
                <>
                    <rect width="20" height="15" fill="#E30A17" />
                    {/* A white disc with the field colour set into it leaves the horns right. */}
                    <circle cx="7.4" cy="7.5" r="4.25" fill="#FFFFFF" />
                    <circle cx="8.75" cy="7.5" r="3.4" fill="#E30A17" />
                    <polygon
                        points="12.50,5.15 13.03,6.77 14.73,6.77 13.35,7.78 13.88,9.40 12.50,8.40 11.12,9.40 11.65,7.78 10.27,6.77 11.97,6.77"
                        fill="#FFFFFF"
                    />
                </>
            )
        case 'vn':
            return (
                <>
                    <rect width="20" height="15" fill="#DA251D" />
                    <polygon
                        points="10.00,2.50 11.12,5.95 14.76,5.95 11.82,8.09 12.94,11.55 10.00,9.41 7.06,11.55 8.18,8.09 5.24,5.95 8.88,5.95"
                        fill="#FFFF00"
                    />
                </>
            )
        case 'th':
            return (
                <>
                    <rect width="20" height="15" fill="#A51931" />
                    <rect y="2.5" width="20" height="10" fill="#F4F5F8" />
                    <rect y="5" width="20" height="5" fill="#2D2A4A" />
                </>
            )
        case 'in':
            return (
                <>
                    <rect width="20" height="15" fill="#FF9933" />
                    <rect y="5" width="20" height="5" fill="#FFFFFF" />
                    <rect y="10" width="20" height="5" fill="#138808" />
                    {/* The Ashoka Chakra: twenty-four spokes from the hub to the rim. */}
                    <circle
                        cx="10"
                        cy="7.5"
                        r="2.05"
                        fill="none"
                        stroke="#000080"
                        strokeWidth="0.28"
                    />
                    <path d={ashokaSpokes} fill="none" stroke="#000080" strokeWidth="0.16" />
                    <circle cx="10" cy="7.5" r="0.38" fill="#000080" />
                </>
            )
        case 'pt':
            return (
                <>
                    <rect width="20" height="15" fill="#DA291C" />
                    {/* The hoist is green for two fifths of the length, the rest
                        red: the proportion the Portuguese flag is sewn at. */}
                    <rect width="8" height="15" fill="#046A38" />
                    {/* The armillary sphere, on the seam between the two. */}
                    <circle
                        cx="8"
                        cy="7.5"
                        r="4.3"
                        fill="none"
                        stroke="#FFE900"
                        strokeWidth="0.38"
                    />
                    <ellipse
                        cx="8"
                        cy="7.5"
                        rx="4.3"
                        ry="1.55"
                        fill="none"
                        stroke="#FFE900"
                        strokeWidth="0.26"
                    />
                    <ellipse
                        cx="8"
                        cy="7.5"
                        rx="1.55"
                        ry="4.3"
                        fill="none"
                        stroke="#FFE900"
                        strokeWidth="0.26"
                    />
                    {/* The shield: castles in yellow, a white field in a red rim. */}
                    <path
                        d="M6.55 5.15h2.9v2.75q0 1.95-1.45 2.6-1.45-.65-1.45-2.6z"
                        fill="#FFE900"
                    />
                    <path
                        d="M6.95 5.55h2.1v2.35q0 1.5-1.05 2.05-1.05-.55-1.05-2.05z"
                        fill="#FFFFFF"
                        stroke="#DA291C"
                        strokeWidth="0.32"
                    />
                </>
            )
        case 'sa':
            return (
                <>
                    <rect width="20" height="15" fill="#005430" />
                    {/* The shahada, as the calligraphic line the flag reads as
                        at this size, over the sword below it. */}
                    <path
                        d="M4.6 5.5q2.4-1.3 5.4-.2t5.4-.2"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="0.52"
                        strokeLinecap="round"
                    />
                    <path
                        d="M6.2 6.7h7.6"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="0.26"
                        strokeLinecap="round"
                    />
                    {/* The sword: blade and point to the hoist, hilt to the fly. */}
                    <path
                        d="M4.2 10.1h10"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="0.42"
                        strokeLinecap="round"
                    />
                    <path d="M4.2 9.92 2.9 10.1l1.3.18z" fill="#FFFFFF" />
                    <path
                        d="M14.2 9.15v1.9"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="0.36"
                        strokeLinecap="round"
                    />
                    <path
                        d="M14.55 10.1h1.25"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="0.34"
                        strokeLinecap="round"
                    />
                </>
            )
        case 'ir':
            return (
                <>
                    <rect width="20" height="15" fill="#239F40" />
                    <rect y="5" width="20" height="5" fill="#FFFFFF" />
                    <rect y="10" width="20" height="5" fill="#DA0000" />
                    {/* The emblem of Iran: the symmetric red mark of the white band. */}
                    <g fill="none" stroke="#DA0000" strokeLinecap="round">
                        <path d="M9.05 6.2q-.62 1.35 0 2.85" strokeWidth="0.42" />
                        <path d="M10.95 6.2q.62 1.35 0 2.85" strokeWidth="0.42" />
                        <path d="M10 5.4v4.05" strokeWidth="0.4" />
                        <path d="M9.75 5.1h.5" strokeWidth="0.26" />
                        <path d="M9.25 9.45h1.5" strokeWidth="0.34" />
                    </g>
                </>
            )
        case 'pk':
            return (
                <>
                    <rect width="20" height="15" fill="#01411C" />
                    {/* A white stripe along the hoist, a quarter of the field. */}
                    <rect width="5" height="15" fill="#FFFFFF" />
                    {/* The crescent: a white disc with the field set into it,
                        which leaves the horns open to the upper right. */}
                    <circle cx="12.5" cy="7.5" r="4" fill="#FFFFFF" />
                    <circle cx="13.55" cy="6.45" r="3.7" fill="#01411C" />
                    <polygon
                        points="13.96,4.13 15.64,6.27 13.17,5.65 15.49,4.51 14.21,6.97"
                        fill="#FFFFFF"
                    />
                </>
            )
    }
}

/**
 * One rectangular flag: a crisp 4:3 panel with a small architectural corner
 * radius and a hairline edge, the same edge the rest of the site uses to
 * separate a surface from its neighbour.
 *
 * The height follows from the width, so the artwork fills its box exactly.
 */
export function LanguageFlag({ language, width }: { language: DocsLanguage; width: number }) {
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
    const frameClipId = `${uid}-frame`
    const saltireClipId = `${uid}-saltire`
    const globeClipId = `${uid}-globe`
    return (
        <svg
            width={width}
            height={(width * 3) / 4}
            viewBox="0 0 20 15"
            aria-hidden="true"
            focusable="false"
            className="language-flag">
            <defs>
                <clipPath id={frameClipId}>
                    <rect width="20" height="15" rx="1.5" />
                </clipPath>
                <clipPath id={saltireClipId}>
                    <path d={unionJackOffset} />
                </clipPath>
                <clipPath id={globeClipId}>
                    <circle cx="10" cy="7.5" r="3.4" />
                </clipPath>
            </defs>
            <g clipPath={`url(#${frameClipId})`}>
                <FlagArt
                    flag={flagOf[language]}
                    saltireClipId={saltireClipId}
                    globeClipId={globeClipId}
                />
            </g>
            {/* Drawn inside the frame so the hairline stays one pixel at every size. */}
            <rect
                x="0.5"
                y="0.5"
                width="19"
                height="14"
                rx="1.2"
                fill="none"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                className="language-flag-edge"
            />
        </svg>
    )
}

/**
 * The one language switcher of the site, used by the public header and by
 * the documentation layout.
 *
 * Items are real links (`href` and `hrefLang`), so crawlers follow them and
 * Cmd/Ctrl-click opens a new tab; a plain click goes through the router
 * instead, so switching language swaps the page in place without a reload.
 * The choice is also remembered for the next visit.
 */
export function LanguageMenu({
    className,
    showLabel = false,
}: {
    className?: string
    showLabel?: boolean
}) {
    const pathname = useRouterState({ select: state => state.location.pathname })
    const href = useRouterState({ select: state => state.location.href })
    const locale = localeFromPathname(pathname)
    const label = useSiteCopy(locale).languageMenu.label
    const router = useRouter()
    const [open, setOpen] = useState(false)

    const switchTo = (event: MouseEvent, language: DocsLanguage) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
            return
        event.preventDefault()
        rememberLocale(language)
        setOpen(false)
        void router.navigate(languageSwitchNavigation(href, language))
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                type="button"
                aria-label={`${label}: ${languageNames[locale]}`}
                className={`language-menu-trigger ${showLabel ? 'language-menu-trigger-labeled' : ''} ${className ?? ''}`}>
                <LanguageFlag language={locale} width={18} />
                {showLabel ? (
                    <span lang={locale} className="language-menu-current">
                        {languageNames[locale]}
                    </span>
                ) : null}
                <AltArrowDownIcon
                    size={12}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="language-menu-chevron"
                />
            </PopoverTrigger>
            <PopoverContent
                // The menu names languages; the instruction lives only in the
                // trigger's aria-label, never as visible text.
                role="group"
                aria-label={label}
                align="end"
                sideOffset={6}
                padded={false}
                className="language-menu-popup">
                {i18n.languages.map(language => (
                    <a
                        key={language}
                        href={localizePath(href, language)}
                        hrefLang={language}
                        aria-current={language === locale ? 'page' : undefined}
                        onClick={event => switchTo(event, language)}
                        className="language-menu-item">
                        <LanguageFlag language={language} width={16} />
                        <span lang={language} className="language-menu-name">
                            {languageNames[language]}
                        </span>
                        {language === locale ? (
                            <CheckIcon
                                size={12}
                                strokeWidth={2.2}
                                aria-hidden="true"
                                className="language-menu-check"
                            />
                        ) : null}
                    </a>
                ))}
            </PopoverContent>
        </Popover>
    )
}
