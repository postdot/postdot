import { createFileRoute, redirect } from '@tanstack/react-router'

import { authApi } from '@/lib/auth-api'

export const Route = createFileRoute('/')({
    loader: async () => {
        const session = await authApi.getSession()
        throw redirect({ to: session === null ? '/login' : '/dashboard', replace: true })
    },
})
