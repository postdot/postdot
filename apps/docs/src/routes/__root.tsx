import { HeadContent, Scripts, createRootRoute, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import hostGrotesk from '@/assets/host-grotesk-latin.woff2?url'
import { Analytics } from '@/components/analytics'
import { CookieConsent } from '@/components/cookie-consent'
import { Providers, PublicThemeScript } from '@/components/providers'
import { PublicError } from '@/components/public-error'
import { inLanguageForPathname, localeDir, localeFromPathname } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { officialProfiles, projectLinks } from '@/lib/project-links'
import { preloadPublicCopy } from '@/lib/public-copy'
import { siteDescription, siteName, siteUrl } from '@/lib/social-metadata'

import appCss from '@/styles/globals.css?url'

export const Route = createRootRoute({
    // The provider and the chrome read the current locale with `use()`;
    // settling its chunk here covers every route, including the 404 page.
    loader: async ({ location }) => {
        const locale = localeFromPathname(location.pathname)
        await Promise.all([preloadLocale(locale), preloadPublicCopy(locale)])
        if (location.pathname.includes('/alternatives')) {
            const { preloadAlternatives } = await import('@/lib/alternatives-copy')
            await preloadAlternatives(locale)
        }
    },
    head: () => ({
        meta: [
            { charSet: 'utf-8' },
            { name: 'viewport', content: 'width=device-width, initial-scale=1' },
            { name: 'description', content: siteDescription },
        ],
        links: [
            { rel: 'stylesheet', href: appCss },
            // The font is named by the stylesheet; preloading it removes that wait.
            {
                rel: 'preload',
                href: hostGrotesk,
                as: 'font',
                type: 'font/woff2',
                crossOrigin: 'anonymous',
            },
            { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
            { rel: 'icon', href: '/icon-192.png', type: 'image/png', sizes: '192x192' },
            { rel: 'icon', href: '/favicon.ico', type: 'image/x-icon', sizes: '32x32' },
            { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' },
            { rel: 'alternate', type: 'text/plain', href: '/llms.txt', title: 'LLMs Context' },
        ],
    }),
    shellComponent: RootDocument,
    notFoundComponent: () => <PublicError notFound />,
    errorComponent: ({ reset }) => <PublicError retry={reset} />,
})

function RootDocument({ children }: { children: ReactNode }) {
    const pathname = useRouterState({ select: state => state.location.pathname })
    const lang = localeFromPathname(pathname)
    // Arabic, Persian and Urdu read right to left: the base direction lives on
    // the document, so every block, list and scroll container follows it. Code
    // and paths opt back into `ltr` in the stylesheet.
    const dir = localeDir(lang)
    const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebSite',
                '@id': `${siteUrl}/#website`,
                url: siteUrl,
                name: siteName,
                description: siteDescription,
                inLanguage: inLanguageForPathname(pathname),
            },
            {
                '@type': 'SoftwareApplication',
                '@id': `${siteUrl}/#software`,
                name: siteName,
                description: siteDescription,
                applicationCategory: 'BusinessApplication',
                operatingSystem: 'All',
                url: siteUrl,
                license: `${projectLinks.github}/blob/main/LICENSE`,
                sameAs: officialProfiles,
                offers: {
                    '@type': 'Offer',
                    price: '0',
                    priceCurrency: 'USD',
                },
            },
        ],
    }

    return (
        <html lang={lang} dir={dir} suppressHydrationWarning>
            <head>
                <HeadContent />
                <PublicThemeScript />
                <script
                    type="application/ld+json"
                    dangerouslySetInnerHTML={{
                        __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
                    }}
                />
            </head>
            <body>
                <Providers>{children}</Providers>
                <Analytics />
                <CookieConsent locale={lang} />
                <Scripts />
            </body>
        </html>
    )
}
