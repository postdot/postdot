import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'

import { api, type ProviderApplication, type ProviderApplicationProvider } from '@/lib/api'
import { installedProviders, providerRegistry } from '@/providers/registry'

export type ProviderReadiness = 'ready' | 'not_configured' | 'unavailable'

/** The channel fields platform readiness is decided from, in either scope. */
export interface PlatformSetupSubject {
    readonly executionMode: string
    readonly state: string
    readonly execution: { readonly kind: string; readonly contractId?: string }
}

/**
 * Whether a platform is configured on this installation, read once for the
 * whole list (audit H1, F2). Both channel scopes ask the same question of the
 * same answer, so one channel never reads "Setup needed" in one scope and
 * "Not connected" in the other: the answer belongs to the installation, and
 * any project the caller can read returns it, so the workspace list asks
 * through the project that manages its channels.
 */
export function useProviderSetup({
    enabled = true,
    isInstanceAdmin,
    projectId,
}: {
    readonly enabled?: boolean
    readonly isInstanceAdmin: boolean
    /** Any project the caller can read; readiness is not the project's. */
    readonly projectId: string | undefined
}) {
    const connectedList = enabled && projectId !== undefined
    const [readiness, setReadiness] = useState<
        Partial<Record<ProviderApplicationProvider, ProviderReadiness>>
    >({})
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        if (!connectedList) return
        let cancelled = false
        setReadiness({})
        void api
            .listPublisherConnections(projectId!)
            .then(response => {
                if (!cancelled) setReadiness(response.oauthReadiness)
            })
            .catch(() => {
                if (!cancelled)
                    setReadiness(
                        Object.fromEntries(
                            installedProviders.flatMap(definition => {
                                const provider = providerRegistry.get(
                                    definition.id
                                )?.applicationProvider
                                return provider ? [[provider, 'unavailable' as const]] : []
                            })
                        )
                    )
            })
        return () => {
            cancelled = true
        }
    }, [attempt, connectedList, projectId])

    const applications = useQuery({
        enabled: enabled && isInstanceAdmin,
        queryFn: () => api.listProviderApplications(),
        queryKey: ['provider-applications'],
        staleTime: 30_000,
    })
    const active = useMemo(
        () =>
            (applications.data?.applications ?? []).filter(
                (application: ProviderApplication) => application.state === 'active'
            ),
        [applications.data]
    )

    function applicationsFor(provider: ProviderApplicationProvider) {
        return active.filter(application => application.providerId === provider)
    }

    function setupNeedsPlatform(profileId: string | undefined): boolean {
        if (profileId === undefined || !isProviderApplicationProvider(profileId)) return false
        return readiness[profileId] === 'not_configured' && applicationsFor(profileId).length === 0
    }

    return {
        applications,
        applicationsFor,
        providerApplications: active,
        readiness,
        recheck: () => setAttempt(value => value + 1),
        /** The platform itself is not set up, so connecting cannot succeed yet. */
        needsSetup(channel: PlatformSetupSubject): boolean {
            if (channel.state === 'archived' || channel.executionMode === 'manual') return false
            if (channel.execution.kind !== 'built_in') return false
            return setupNeedsPlatform(channel.execution.contractId)
        },
        /** The same question, asked of a platform by its name alone. */
        needsSetupFor(profileId: string): boolean {
            return setupNeedsPlatform(profileId)
        },
        /** Studio could not learn whether this platform can connect. */
        readinessUnavailable(channel: PlatformSetupSubject): boolean {
            if (channel.execution.kind !== 'built_in') return false
            const provider = channel.execution.contractId
            if (provider === undefined || !isProviderApplicationProvider(provider)) return false
            return readiness[provider] === 'unavailable' && applicationsFor(provider).length === 0
        },
    }
}

/**
 * The platform itself is not set up on this installation, so connecting cannot
 * succeed yet. Studio says so before a person creates the channel (audit F2).
 */
export function platformNeedsSetup({
    activeApplicationProviders,
    profileId,
    readiness,
}: {
    readonly activeApplicationProviders: readonly string[]
    readonly profileId: string | undefined
    readonly readiness: Partial<Record<string, ProviderReadiness>>
}): boolean {
    if (profileId === undefined || !isProviderApplicationProvider(profileId)) return false
    return (
        readiness[profileId] === 'not_configured' && !activeApplicationProviders.includes(profileId)
    )
}

export function providerOf(channel: PlatformSetupSubject): ProviderApplicationProvider | undefined {
    if (channel.execution.kind !== 'built_in') return undefined
    const provider = channel.execution.contractId
    return provider !== undefined && isProviderApplicationProvider(provider) ? provider : undefined
}

function isProviderApplicationProvider(value: string): value is ProviderApplicationProvider {
    return providerRegistry.get(value)?.applicationProvider !== undefined
}
