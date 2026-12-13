import type { ReactNode } from 'react'

import { type DocsLanguage } from '@/lib/i18n'
import { usePublicCopy } from '@/lib/public-copy'

import { PublicFooter } from './public-footer'
import { PublicHeader } from './public-header'

import './legal-page.css'
import './public-home.css'

export function LegalPage({
    title,
    updated,
    children,
    locale = 'en',
}: {
    title: string
    updated: string
    children: ReactNode
    locale?: DocsLanguage
}) {
    const lastUpdated = usePublicCopy(locale).legalPage.lastUpdated
    return (
        <div className="public-home">
            <PublicHeader />
            <main id="main-content" tabIndex={-1} className="legal-main">
                <h1>{title}</h1>
                <p className="legal-updated">
                    {lastUpdated} {updated}
                </p>
                {children}
            </main>
            <PublicFooter />
        </div>
    )
}
