import { createFileRoute, redirect } from '@tanstack/react-router'

import { localeBeforeLoad } from '@/lib/lang-route'

export const Route = createFileRoute('/$lang/compare/$slug')({
    beforeLoad: ({ params, location }) => {
        const { locale } = localeBeforeLoad({ params, location })
        throw redirect({
            to: '/$lang/alternatives/$slug',
            params: { lang: locale, slug: params.slug },
            statusCode: 301,
        })
    },
})
