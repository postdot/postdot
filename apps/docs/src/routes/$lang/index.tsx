import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { PublicHome } from '@/components/public-home'
import { defaultLocale, landingAlternates, parseLocale } from '@/lib/i18n'
import { preloadLocale } from '@/lib/locale-data'
import { withMaterial } from '@/lib/material'
import { seo } from '@/lib/social-metadata'

/**
 * The localized landing page, `/fr`, `/es`, …
 *
 * English keeps the unprefixed root, so `/en` redirects to `/`. Every other
 * locale renders the landing page in its language, with its own title,
 * description and `hreflang` alternates; links inside it point at the
 * localized documentation tree, while the public sections that have no
 * translation keep their English address.
 */
export const Route = createFileRoute('/$lang/')({
    beforeLoad: ({ params }) => {
        const locale = parseLocale(params.lang)
        if (!locale) throw notFound()

        if (locale === defaultLocale) {
            throw redirect({ href: '/', statusCode: 301 })
        }

        return { locale }
    },
    loader: async ({ context }) => {
        const bundle = await preloadLocale(context.locale)
        return {
            locale: context.locale,
            title: bundle.site.meta.title,
            description: bundle.site.meta.description,
        }
    },
    head: ({ loaderData }) =>
        withMaterial(
            seo({
                title: loaderData?.title ?? '',
                description: loaderData?.description ?? '',
                image: '/og/home.png',
                path: `/${loaderData?.locale ?? 'en'}`,
                locale: loaderData?.locale ?? 'en',
                alternates: landingAlternates(),
            })
        ),
    component: LocalizedHome,
})

function LocalizedHome() {
    const { locale } = Route.useLoaderData()
    return <PublicHome locale={locale} />
}
