import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { useId, useState, type MouseEvent } from 'react'

import {
    type DocsLanguage,
    i18n,
    languageNames,
    localizePath,
    localeFromPathname,
    rememberLocale,
} from '@/lib/i18n'
import { useSiteCopy } from '@/lib/site-copy'

import './language-menu.css'

const flagOf: Record<DocsLanguage, string> = {
    en: 'gb',
    fr: 'fr',
    es: 'es',
    de: 'de',
    it: 'it',
    pt: 'br',
    nl: 'nl',
    pl: 'pl',
}

/**
 * A crisp circular country flag drawn inline, so the switcher makes no
 * request and stays sharp at every size. Shapes are clipped to the circle;
 * colours are the flag's own.
 */
function LanguageFlag({ language, size }: { language: DocsLanguage; size: number }) {
    const clipId = useId().replace(/[^a-zA-Z0-9]/g, '')
    const flag = flagOf[language]
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            className="language-flag">
            <clipPath id={clipId}>
                <circle cx="12" cy="12" r="11.5" />
            </clipPath>
            <g clipPath={`url(#${clipId})`}>
                {flag === 'gb' ? (
                    <>
                        <rect x="0" y="0" width="24" height="24" fill="#012169" />
                        <path d="M0 0L24 24M24 0L0 24" stroke="#fff" strokeWidth="4.5" />
                        <path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" strokeWidth="1.6" />
                        <rect x="9.5" y="0" width="5" height="24" fill="#fff" />
                        <rect x="0" y="9.5" width="24" height="5" fill="#fff" />
                        <rect x="10.5" y="0" width="3" height="24" fill="#C8102E" />
                        <rect x="0" y="10.5" width="24" height="3" fill="#C8102E" />
                    </>
                ) : flag === 'fr' ? (
                    <>
                        <rect x="0" y="0" width="8" height="24" fill="#0055A4" />
                        <rect x="8" y="0" width="8" height="24" fill="#fff" />
                        <rect x="16" y="0" width="8" height="24" fill="#EF4135" />
                    </>
                ) : flag === 'es' ? (
                    <>
                        <rect x="0" y="0" width="24" height="6" fill="#AA151B" />
                        <rect x="0" y="6" width="24" height="12" fill="#F1BF00" />
                        <rect x="0" y="18" width="24" height="6" fill="#AA151B" />
                        <rect
                            x="10"
                            y="9"
                            width="4"
                            height="6"
                            fill="#AA151B"
                            stroke="#F1BF00"
                            strokeWidth="0.6"
                        />
                    </>
                ) : flag === 'de' ? (
                    <>
                        <rect x="0" y="0" width="24" height="8" fill="#000" />
                        <rect x="0" y="8" width="24" height="8" fill="#DD0000" />
                        <rect x="0" y="16" width="24" height="8" fill="#FFCE00" />
                    </>
                ) : flag === 'it' ? (
                    <>
                        <rect x="0" y="0" width="8" height="24" fill="#009246" />
                        <rect x="8" y="0" width="8" height="24" fill="#fff" />
                        <rect x="16" y="0" width="8" height="24" fill="#CE2B37" />
                    </>
                ) : flag === 'br' ? (
                    <>
                        <rect x="0" y="0" width="24" height="24" fill="#009739" />
                        <polygon points="12,2.5 21.5,12 12,21.5 2.5,12" fill="#FEDD00" />
                        <circle cx="12" cy="12" r="4.4" fill="#012169" />
                        <path
                            d="M8.4 10.6Q12 14.2 15.6 13.4"
                            stroke="#fff"
                            strokeWidth="0.9"
                            fill="none"
                        />
                    </>
                ) : flag === 'nl' ? (
                    <>
                        <rect x="0" y="0" width="24" height="8" fill="#AE1C28" />
                        <rect x="0" y="8" width="24" height="8" fill="#fff" />
                        <rect x="0" y="16" width="24" height="8" fill="#21468B" />
                    </>
                ) : (
                    <>
                        <rect x="0" y="0" width="24" height="12" fill="#fff" />
                        <rect x="0" y="12" width="24" height="12" fill="#DC143C" />
                    </>
                )}
            </g>
            <circle
                cx="12"
                cy="12"
                r="11.5"
                fill="none"
                stroke="rgb(0 0 0 / 14%)"
                strokeWidth="0.7"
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
        void router.navigate({ href: localizePath(href, language) })
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                type="button"
                aria-label={`${label}: ${languageNames[locale]}`}
                className={`language-menu-trigger ${showLabel ? 'language-menu-trigger-labeled' : ''} ${className ?? ''}`}>
                <LanguageFlag language={locale} size={20} />
                {showLabel ? (
                    <span lang={locale} className="language-menu-current">
                        {languageNames[locale]}
                    </span>
                ) : null}
                <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    focusable="false"
                    className="language-menu-chevron">
                    <path
                        d="M5 9l7 7 7-7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </PopoverTrigger>
            <PopoverContent
                // The menu names languages; the instruction lives only in the
                // trigger's aria-label, never as visible text.
                role="group"
                aria-label={label}
                align="end"
                sideOffset={8}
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
                        <LanguageFlag language={language} size={24} />
                        <span lang={language}>{languageNames[language]}</span>
                    </a>
                ))}
            </PopoverContent>
        </Popover>
    )
}
