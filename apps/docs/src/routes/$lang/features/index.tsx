import { createFileRoute } from '@tanstack/react-router'

import { EditorialIndex } from '@/components/editorial-page'
import { editorialImage, getEditorialSection } from '@/lib/editorial'
import { localizedAlternates } from '@/lib/i18n'
import { localeBeforeLoad } from '@/lib/lang-route'
import { preloadLocale } from '@/lib/locale-data'
import { preloadPublicCopy } from '@/lib/public-copy'
import { seo } from '@/lib/social-metadata'

export const Route = createFileRoute('/$lang/features/')({
    beforeLoad: localeBeforeLoad,
    loader: async ({ context }) => {
        const pub = await preloadPublicCopy(context.locale)
        await preloadLocale(context.locale)
        const area = pub.editorial.sections['features']
        return { locale: context.locale, title: area.title, description: area.description }
    },
    head: ({ loaderData }) =>
        seo({
            title: loaderData?.title ?? '',
            description: loaderData?.description ?? '',
            image: editorialImage('/features'),
            path: `/${loaderData?.locale ?? 'en'}/features`,
            locale: loaderData?.locale ?? 'en',
            alternates: localizedAlternates('/features'),
        }),
    component: Page,
})

function Page() {
    const { locale } = Route.useLoaderData()
    const pages = getEditorialSection('features').source.getPages(locale)
    return <EditorialIndex section="features" pages={pages as never} locale={locale} />
}
