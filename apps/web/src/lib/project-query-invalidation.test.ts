import { expect, test } from 'bun:test'

import { QueryClient, QueryObserver } from '@tanstack/react-query'

import {
    projectEventRefreshScope,
    projectRefreshKeys,
    refreshPublicationResources,
    refreshChannelResources,
} from './project-query-invalidation'
import { projectQueryKeys } from './project-query-keys'

test('publication writes refresh observed feature data without reading navigation or inactive/foreign features', async () => {
    const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    const reads = { visible: 0, inactive: 0, navigation: 0, foreign: 0 }
    const visible = {
        queryKey: projectQueryKeys.publications('one'),
        queryFn: async () => ++reads.visible,
    }
    const inactive = {
        queryKey: projectQueryKeys.duePublications('one'),
        queryFn: async () => ++reads.inactive,
    }
    const navigation = {
        queryKey: projectQueryKeys.channels('one'),
        queryFn: async () => ++reads.navigation,
    }
    const foreign = {
        queryKey: projectQueryKeys.publications('two'),
        queryFn: async () => ++reads.foreign,
    }
    try {
        await Promise.all([
            client.fetchQuery(visible),
            client.fetchQuery(inactive),
            client.fetchQuery(navigation),
            client.fetchQuery(foreign),
        ])
        const observer = new QueryObserver(client, visible)
        const unsubscribe = observer.subscribe(() => {})
        try {
            await refreshPublicationResources(client, 'one')
            expect(reads).toEqual({ visible: 2, inactive: 1, navigation: 1, foreign: 1 })
            expect(client.getQueryState(inactive.queryKey)?.isInvalidated).toBe(true)
            expect(client.getQueryState(navigation.queryKey)?.isInvalidated).toBe(false)
            expect(client.getQueryState(foreign.queryKey)?.isInvalidated).toBe(false)
            await client.fetchQuery(inactive)
            expect(reads.inactive).toBe(2)
        } finally {
            unsubscribe()
        }
    } finally {
        client.clear()
    }
})

test('publication writes refresh the inbox query the panel actually reads', async () => {
    const client = new QueryClient()
    const keys = {
        projectInbox: ['notifications', 'one'],
        allInbox: ['notifications', 'all'],
        foreignInbox: ['notifications', 'two'],
        projectRootNotifications: projectQueryKeys.notifications('one'),
    }
    try {
        for (const key of Object.values(keys)) client.setQueryData(key, 'snapshot')
        await refreshPublicationResources(client, 'one')
        expect(client.getQueryState(keys.projectInbox)?.isInvalidated).toBe(true)
        expect(client.getQueryState(keys.allInbox)?.isInvalidated).toBe(true)
        expect(client.getQueryState(keys.foreignInbox)?.isInvalidated).toBe(false)
        expect(client.getQueryState(keys.projectRootNotifications)?.isInvalidated).toBe(false)
    } finally {
        client.clear()
    }
})

test('channel mutations invalidate their navigation data and publication projections while preserving membership and tag catalog', async () => {
    const client = new QueryClient()
    const keys = {
        channels: projectQueryKeys.channels('one'),
        connections: projectQueryKeys.connections('one'),
        destinations: projectQueryKeys.publicationDestinations('one'),
        publications: projectQueryKeys.publications('one'),
        membership: projectQueryKeys.membership('one'),
        tags: projectQueryKeys.projectTagsCatalog('one'),
    }
    try {
        for (const key of Object.values(keys)) client.setQueryData(key, 'snapshot')
        await refreshChannelResources(client, 'one')
        for (const name of ['channels', 'connections', 'publications', 'destinations'] as const)
            expect(client.getQueryState(keys[name])?.isInvalidated).toBe(true)
        for (const name of ['membership', 'tags'] as const)
            expect(client.getQueryState(keys[name])?.isInvalidated).toBe(false)
    } finally {
        client.clear()
    }
})

test('delivery reports and comparisons become stale with publication events without fetching dormant reports', async () => {
    const client = new QueryClient()
    const local = [...projectQueryKeys.deliveryAnalytics('one'), 30]
    const comparison = [...projectQueryKeys.deliveryAnalytics('one'), 'comparison', 30]
    const foreign = [...projectQueryKeys.deliveryAnalytics('two'), 30]
    try {
        for (const key of [local, comparison, foreign]) client.setQueryData(key, 'snapshot')
        await refreshPublicationResources(client, 'one')
        expect(client.getQueryState(local)?.isInvalidated).toBe(true)
        expect(client.getQueryState(comparison)?.isInvalidated).toBe(true)
        expect(client.getQueryState(foreign)?.isInvalidated).toBe(false)
    } finally {
        client.clear()
    }
})

test('project policy updates invalidate the project post-policy query for other open clients', () => {
    const scope = projectEventRefreshScope('project.policy.updated')
    expect(scope).toBe('project')
    expect(projectRefreshKeys('one', scope)).toContainEqual(projectQueryKeys.postPolicy('one'))
})
