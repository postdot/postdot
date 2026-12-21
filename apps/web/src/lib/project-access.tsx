import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { api, type ProjectMemberRole } from './api'
import {
    accessFailureFingerprint,
    decideVerificationRecovery,
    isAccessRefusalError,
} from './project-access-verification'
import {
    projectQueryKeys,
    restartProjectRealtime,
    subscribeProjectAccessRevocation,
} from './project-realtime'

type AccessStatus = 'confirmed' | 'verifying' | 'denied' | 'technical-error'

export function useProjectAccess(projectId: string, role: ProjectMemberRole) {
    const client = useQueryClient()
    const [revision, setRevision] = useState(0)
    const [status, setStatus] = useState<AccessStatus>('confirmed')
    const state = useRef({
        status: 'confirmed' as AccessStatus,
        epoch: 0,
        role,
        // The last failure fingerprint verified per query hash, so one
        // refused read starts at most one membership check.
        verifiedFailures: new Map<string, string>(),
    })
    useEffect(() => {
        state.current.role = role
    }, [role])
    const verify = useCallback(
        async (failure?: { readonly queryHash: string; readonly errorUpdatedAt: number }) => {
            if (state.current.status === 'verifying' || state.current.status === 'denied') return
            if (failure !== undefined) {
                const fingerprint = accessFailureFingerprint(
                    failure.queryHash,
                    failure.errorUpdatedAt
                )
                if (state.current.verifiedFailures.get(failure.queryHash) === fingerprint) return
                state.current.verifiedFailures.set(failure.queryHash, fingerprint)
            }
            const previousStatus = state.current.status
            const previousRole = state.current.role
            const epoch = ++state.current.epoch
            state.current.status = 'verifying'
            setStatus('verifying')
            const current = () => state.current.epoch === epoch
            try {
                const response = await api.getProjectMembership(projectId)
                if (!current()) return
                const recovery = decideVerificationRecovery({
                    previousStatus,
                    previousRole,
                    nextRole: response.membership.role,
                })
                if (recovery === 'restore-only') {
                    // Membership confirms the access already shown. Walk the
                    // transient verifying state back without touching reads
                    // or realtime: invalidating or restarting would refetch
                    // the query that just refused and loop forever.
                    state.current.role = response.membership.role
                    client.setQueryData(projectQueryKeys.membership(projectId), response)
                    state.current.status = 'confirmed'
                    setStatus('confirmed')
                    return
                }
                // Cancel this project's old reads before installing fresh membership.
                // Cancelling unrelated resources or clearing the shared cache is unnecessary.
                await client.cancelQueries({
                    predicate: query => isProjectAccessQuery(query.queryKey, projectId),
                })
                if (!current()) return
                state.current.role = response.membership.role
                client.setQueryData(projectQueryKeys.membership(projectId), response)
                await client.invalidateQueries({
                    predicate: query =>
                        isProjectAccessQuery(query.queryKey, projectId) &&
                        query.queryKey[3] !== 'membership',
                    refetchType: 'active',
                })
                if (!current()) return
                setRevision(value => value + 1)
                state.current.status = 'confirmed'
                setStatus('confirmed')
                restartProjectRealtime(projectId)
            } catch (error) {
                if (!current()) return
                const next = isAccessRefusalError(error) ? 'denied' : 'technical-error'
                state.current.status = next
                setStatus(next)
            }
        },
        [client, projectId]
    )
    useEffect(() => {
        const unsubscribe = subscribeProjectAccessRevocation(projectId, () => {
            void verify()
        })
        const unsubscribeErrors = client.getQueryCache().subscribe(event => {
            if (event.type !== 'updated' || event.action.type !== 'error') return
            const key = event.query.queryKey
            const error = event.query.state.error
            if (key[0] === 'project' && key[1] === projectId && isAccessRefusalError(error))
                void verify({
                    queryHash: event.query.queryHash,
                    errorUpdatedAt: event.query.state.errorUpdatedAt,
                })
        })
        return () => {
            state.current.epoch++
            unsubscribe()
            unsubscribeErrors()
        }
    }, [client, projectId, verify])
    // Stable identities: consumers (the queue's action objects) memoize on
    // this value, so a fresh object or fresh callbacks per render would
    // re-render every row on any provider render.
    const canWrite = useCallback(
        () => state.current.status === 'confirmed' && state.current.role !== 'viewer',
        []
    )
    const captureEpoch = useCallback(() => state.current.epoch, [])
    const isCurrent = useCallback(
        (epoch: number) => state.current.epoch === epoch && state.current.status === 'confirmed',
        []
    )
    const reportRefusal = useCallback(
        (error: unknown) => {
            if (isAccessRefusalError(error)) void verify()
        },
        [verify]
    )
    return useMemo(
        () => ({ status, revision, verify, canWrite, captureEpoch, isCurrent, reportRefusal }),
        [status, revision, verify, canWrite, captureEpoch, isCurrent, reportRefusal]
    )
}

export type ProjectAccess = ReturnType<typeof useProjectAccess>
export const ProjectAccessContext = createContext<ProjectAccess | null>(null)
export const useOptionalProjectAccess = () => useContext(ProjectAccessContext)

function isProjectAccessQuery(key: readonly unknown[], projectId: string) {
    return (
        (key[0] === 'project' && key[1] === projectId) ||
        (key[0] === 'resource-impact' && key[1] === 'project' && key[2] === projectId)
    )
}
