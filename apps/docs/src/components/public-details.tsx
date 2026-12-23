// cspell:words Cześć Merhaba Xin chào
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Pinterest from '~icons/logos/pinterest'
import TikTok from '~icons/logos/tiktok-icon'

import { type DocsLanguage, i18n, isRtlLocale, languageNames, localizePath } from '@/lib/i18n'
import type { SiteCopy } from '@/lib/site-copy/types'
import { useReducedMotion } from '@/lib/use-reduced-motion'

import { LanguageFlag } from './language-menu'
import { networkMarks } from './network-marks'
import { Photo } from './photo'
import { Link } from './site-link'

import './public-details.css'

/** Steps through `count` values while the element is in view, and holds while a person points at it. */
function useCycle(count: number, every: number) {
    const ref = useRef<HTMLElement>(null)
    const [value, setValue] = useState(0)
    const [held, setHeld] = useState(false)
    const [visible, setVisible] = useState(false)
    const reduced = useReducedMotion()
    useEffect(() => {
        const node = ref.current
        if (node === null) return
        const observer = new IntersectionObserver(([entry]) =>
            setVisible(entry?.isIntersecting ?? false)
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    useEffect(() => {
        if (!visible || held || reduced) return
        const timer = setInterval(() => setValue(current => (current + 1) % count), every)
        return () => clearInterval(timer)
    }, [visible, held, reduced, count, every])
    return { ref, value, setValue, hold: setHeld } as const
}

const formats = [
    { ratio: '1:1', name: 'Instagram', Icon: Instagram, width: 58, height: 58 },
    { ratio: '9:16', name: 'TikTok', Icon: TikTok, width: 41, height: 73 },
    { ratio: '16:9', name: 'LinkedIn', Icon: LinkedIn, width: 88, height: 49.5 },
    { ratio: '2:3', name: 'Pinterest', Icon: Pinterest, width: 47, height: 70 },
] as const

/** The image editor at work: one picture reframed for each network, its text still a text. */
export function ExpressionCard({
    copy,
}: {
    readonly copy: SiteCopy['capabilities']['expression']
}) {
    const { ref, value, setValue, hold } = useCycle(formats.length, 2_600)
    const format = formats[value]!
    return (
        <article
            ref={ref}
            className="detail-card detail-editor"
            onPointerEnter={() => hold(true)}
            onPointerLeave={() => hold(false)}>
            <h3>{copy.title}</h3>
            <div className="detail-canvas" aria-hidden="true" dir="ltr">
                <div
                    className="detail-frame"
                    style={
                        {
                            '--frame-width': format.width,
                            '--frame-height': format.height,
                        } as CSSProperties
                    }>
                    <Photo name="low-tide" />
                    <span className="detail-layer">
                        Tide tables, read slowly
                        <i />
                        <i />
                        <i />
                        <i />
                    </span>
                </div>
            </div>
            <div className="detail-formats">
                {formats.map(({ ratio, name, Icon }, index) => (
                    <button
                        key={ratio}
                        type="button"
                        aria-label={`${name}, ${ratio}`}
                        aria-pressed={index === value}
                        onClick={() => setValue(index)}>
                        <Icon width={16} height={16} aria-hidden="true" />
                        {ratio}
                    </button>
                ))}
            </div>
        </article>
    )
}

/** Two rows of marks pass by; under them, what Postdot sends to an address of your own. */
export function ChannelsCard({ copy }: { readonly copy: SiteCopy['capabilities']['channels'] }) {
    const half = Math.ceil(networkMarks.length / 2)
    return (
        <article className="detail-card detail-channels">
            <h3>
                {copy.titleFirst}
                <br />
                {copy.titleSecond}
            </h3>
            <div className="detail-marquee" aria-hidden="true" dir="ltr">
                {[networkMarks.slice(0, half), networkMarks.slice(half)].map((row, index) => (
                    <div key={index} className="detail-row">
                        {[...row, ...row].map(({ name, Icon }, position) => (
                            <span key={`${name}-${position}`}>
                                <Icon width={26} height={26} />
                            </span>
                        ))}
                    </div>
                ))}
            </div>
            <pre className="detail-request" aria-hidden="true" dir="ltr">
                <b>POST</b> https://example.com/publish{'\n'}
                {'{\n  '}
                <i>&quot;event&quot;</i>: <em>&quot;publication.delivery&quot;</em>,{'\n  '}
                <i>&quot;channel&quot;</i>: {'{ … }'},{'\n  '}
                <i>&quot;publication&quot;</i>: {'{ … }'}
                {'\n}'}
            </pre>
        </article>
    )
}

const greetings: Record<DocsLanguage, string> = {
    en: 'Hello',
    fr: 'Bonjour',
    es: 'Hola',
    de: 'Hallo',
    it: 'Ciao',
    pt: 'Olá',
    'pt-pt': 'Olá',
    nl: 'Hoi',
    pl: 'Cześć',
    ja: 'こんにちは',
    zh: '你好',
    ko: '안녕하세요',
    id: 'Halo',
    ru: 'Привет',
    tr: 'Merhaba',
    vi: 'Xin chào',
    th: 'สวัสดี',
    hi: 'नमस्ते',
    ar: 'مرحبًا',
    fa: 'سلام',
    ur: 'سلام',
}

/** The site says hello in each of its languages; a flag opens the page in that one. */
export function LanguagesCard({ copy }: { readonly copy: SiteCopy['capabilities']['languages'] }) {
    const languages = i18n.languages as readonly DocsLanguage[]
    const { ref, value, setValue, hold } = useCycle(languages.length, 1_500)
    const language = languages[value]!
    return (
        <article
            ref={ref}
            className="detail-card detail-languages"
            onPointerEnter={() => hold(true)}
            onPointerLeave={() => hold(false)}
            onFocus={() => hold(true)}
            onBlur={() => hold(false)}>
            <h3 className="sr-only">{copy.ariaLabel}</h3>
            <p
                key={language}
                className="detail-greeting"
                aria-hidden="true"
                lang={language}
                dir={isRtlLocale(language) ? 'rtl' : 'ltr'}>
                <strong>{greetings[language]}</strong>
                <span>{languageNames[language]}</span>
            </p>
            <ul className="detail-flags" role="list">
                {languages.map((code, index) => (
                    <li key={code}>
                        <Link
                            href={localizePath('/', code)}
                            lang={code}
                            aria-label={languageNames[code]}
                            data-active={index === value}
                            onPointerEnter={() => setValue(index)}
                            onFocus={() => setValue(index)}>
                            <LanguageFlag language={code} width={40} />
                        </Link>
                    </li>
                ))}
            </ul>
        </article>
    )
}
