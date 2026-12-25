import { useRouter } from 'expo-router'
import { useCallback } from 'react'

import { holdPublication } from './opened-publication'
import type { QueuePublication } from './queue'

/** Opens the page of a post from its row; the list keeps its place under it. */
export function useOpenPublication() {
    const router = useRouter()
    return useCallback(
        ({ lead }: { readonly lead: QueuePublication }) => {
            holdPublication(lead)
            // `navigate` and not `push`: two quick taps open one page.
            router.navigate({ pathname: '/publication', params: { publicationId: lead.id } })
        },
        [router]
    )
}
