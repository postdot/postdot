import { createFileRoute, redirect } from '@tanstack/react-router'

import { localeBeforeLoad } from '@/lib/lang-route'

export const Route = createFileRoute('/$lang/compare/')({
    beforeLoad: ({ params, location }) => {
        const { locale } = localeBeforeLoad({ params, location })
        throw redirect({ to: '/$lang/alternatives', params: { lang: locale }, statusCode: 301 })
    },
})
