import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, ApiError } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

type Details = Awaited<ReturnType<typeof api.getPublicationPlatformPin>>

function reasonFor(code: string | null | undefined) {
    switch (code) {
        case null:
        case undefined:
            return undefined
        case 'unsupported':
            return m.publication_pin_unsupported()
        case 'authentication_required':
        case 'platform_review_required':
            return m.platform_review_instruction()
        case 'reconnect_required':
            return m.publication_pin_reconnect()
        case 'pin_permission_required':
            return m.publication_pin_permission()
        case 'destination_changed':
            return m.publication_pin_destination_changed()
        case 'pin_limit':
            return m.publication_pin_limit()
        case 'profile_unavailable':
            return m.publication_pin_profile()
        case 'profile_changed':
        case 'in_progress':
        case 'write_conflict':
            return m.publication_pin_conflict()
        default:
            return m.publication_pin_failed()
    }
}

export function usePublicationPin(options: {
    projectId: string
    publicationId: string
    platform: string
    visible: boolean
    supported: boolean
    blocked: boolean
    getAccessEpoch: () => number
    onAccessRefused: () => void
    onRefresh: () => Promise<unknown>
}) {
    const { projectId, publicationId, visible, supported } = options
    const client = useQueryClient()
    const key = [...projectQueryKeys.publicationPins(projectId), publicationId]
    const latest = useQuery({
        queryKey: key,
        queryFn: () => api.getPublicationPlatformPin(projectId, publicationId),
        enabled: visible && supported,
        retry: false,
        refetchOnWindowFocus: false,
    })
    const [checking, setChecking] = useState(false)
    const [permission, setPermission] = useState<string>()
    const [confirmation, setConfirmation] = useState<(Details & { requestId: string }) | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string>()
    const [uncertain, setUncertain] = useState(false)

    const details = latest.data
    const reason = !supported
        ? m.publication_pin_unsupported()
        : (reasonFor(permission ?? details?.reason) ??
          (latest.isError ? m.publication_pin_failed() : undefined))

    function handleAccess(error: unknown) {
        if (error instanceof ApiError && [403, 404].includes(error.status))
            options.onAccessRefused()
    }

    async function check() {
        if (!supported || options.blocked || checking || pending) return
        const epoch = options.getAccessEpoch()
        setChecking(true)
        try {
            await client.cancelQueries({ queryKey: key, exact: true })
            const current = await api.getPublicationPlatformPin(projectId, publicationId, true)
            if (epoch !== options.getAccessEpoch()) return
            setPermission(current.reason ?? undefined)
            client.setQueryData(key, current)
        } catch (caught) {
            if (epoch === options.getAccessEpoch()) handleAccess(caught)
        } finally {
            setChecking(false)
        }
    }

    function choose() {
        if (checking || pending || options.blocked || reason || !details?.externalId) return
        setError(undefined)
        setUncertain(false)
        setConfirmation({ ...details, requestId: randomId() })
    }

    async function confirm() {
        if (!confirmation?.externalId || pending || uncertain || options.blocked) return
        const epoch = options.getAccessEpoch()
        setPending(true)
        setError(undefined)
        try {
            const outcome = await api.setPublicationPlatformPin(projectId, publicationId, {
                requestId: confirmation.requestId,
                expectedExternalId: confirmation.externalId,
                expectedRevision: confirmation.revision,
                pinned: !confirmation.pinned,
            })
            if (epoch !== options.getAccessEpoch()) return
            if (outcome.state === 'updated') {
                toast.add({
                    title: outcome.pinned
                        ? m.publication_pin_pinned({ platform: options.platform })
                        : m.publication_pin_unpinned({ platform: options.platform }),
                    type: 'success',
                })
                setConfirmation(null)
            } else {
                if (
                    [
                        'pin_permission_required',
                        'reconnect_required',
                        'authentication_required',
                    ].includes(outcome.code)
                )
                    setPermission(outcome.code)
                setUncertain(true)
                setError(
                    outcome.state === 'uncertain'
                        ? m.publication_pin_uncertain()
                        : reasonFor(outcome.code)
                )
            }
            await latest.refetch()
            await options.onRefresh()
        } catch (caught) {
            if (epoch !== options.getAccessEpoch()) return
            handleAccess(caught)
            setError(
                caught instanceof ApiError ? reasonFor(caught.code) : m.publication_pin_uncertain()
            )
            if (caught instanceof ApiError && caught.status === 409) {
                setUncertain(true)
                await latest.refetch()
            }
        } finally {
            setPending(false)
        }
    }

    return {
        label: details?.pinned
            ? m.publication_pin_unpin_action({ platform: options.platform })
            : m.publication_pin_action({ platform: options.platform }),
        platform: options.platform,
        pinned: supported && details?.pinned === true,
        disabled: options.blocked || pending || checking || Boolean(reason) || !details?.externalId,
        reason,
        check,
        choose,
        confirm,
        confirmation,
        pending,
        error,
        uncertain,
        close() {
            if (!pending) setConfirmation(null)
        },
    }
}
