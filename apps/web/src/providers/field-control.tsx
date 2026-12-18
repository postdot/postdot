import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'

import * as m from '@/paraglide/messages.js'

import type { ProviderFieldDefinition, ProviderFieldProps } from './contract'
const components = new WeakMap<
    ProviderFieldDefinition,
    LazyExoticComponent<ComponentType<ProviderFieldProps>>
>()
export function ProviderFieldControl({
    definition,
    ...props
}: ProviderFieldProps & { readonly definition: ProviderFieldDefinition }) {
    let Component = components.get(definition)
    if (!Component) {
        Component = lazy(definition.loadControl)
        components.set(definition, Component)
    }
    return (
        <Suspense fallback={<FieldLoadingSkeleton />}>
            <Component {...props} />
        </Suspense>
    )
}

/**
 * The control's own field while its chunk loads (audit S19): a label and one
 * input on the form's column, so the row does not change height when the real
 * control arrives.
 */
function FieldLoadingSkeleton() {
    return (
        <SkeletonRegion className="space-y-2" label={m.common_loading()}>
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-9 w-full" />
        </SkeletonRegion>
    )
}
