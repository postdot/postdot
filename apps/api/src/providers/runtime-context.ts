import type { createProviderApplicationStore, DatabaseHandle } from '@postdot/db'

import type { PublisherRuntimeOptions } from '../modules/publishers/runtime'
import type { ProviderApplicationId } from './registry'
export interface ProviderRuntimeContext {
    readonly database: DatabaseHandle
    readonly options: PublisherRuntimeOptions
    readonly providerApplicationStore: ReturnType<
        typeof createProviderApplicationStore<ProviderApplicationId>
    >
    readonly now: () => number
}
