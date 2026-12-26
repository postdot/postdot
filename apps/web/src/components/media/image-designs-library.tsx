import { foldSearchText } from '@postdot/core/settings-search'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ActiveFilters, type FilterGroup, FilterMenu, SortMenu } from '@/components/filter-controls'
import { DesignPicture } from '@/components/image-editor/panels/design-starts'
import { mediaLibraryGridClass } from '@/components/media/media-asset-collection'
import { MediaLibrarySkeleton } from '@/components/media/media-library-skeleton'
import { formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import {
    deleteImageDesign,
    imageDesignsKey,
    setImageTemplate,
    undoImageDesign,
    useImageDesigns,
    type ImageDesign,
} from '@/lib/image-designs'
import * as m from '@/paraglide/messages.js'

const SORTS = {
    newest: [() => m.media_sort_newest(), (a, b) => b.updatedAt - a.updatedAt],
    oldest: [() => m.media_sort_oldest(), (a, b) => a.updatedAt - b.updatedAt],
    name_asc: [() => m.media_sort_name_asc(), (a, b) => a.name.localeCompare(b.name)],
    name_desc: [() => m.media_sort_name_desc(), (a, b) => b.name.localeCompare(a.name)],
} as const satisfies Record<string, [() => string, (a: ImageDesign, b: ImageDesign) => number]>

/** The designs of the project, a place of their own beside its files. */
export function ImageDesignsLibrary({
    projectId,
    onOpen,
}: {
    readonly projectId: string
    readonly onOpen: (design: ImageDesign, asCopy: boolean) => void
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const { data: designs = [], isPending, error, refetch } = useImageDesigns(projectId)
    const [search, setSearch] = useState('')
    const [kind, setKind] = useState('all')
    const [sort, setSort] = useState<keyof typeof SORTS>('newest')
    const [deleting, setDeleting] = useState<ImageDesign | null>(null)
    const change = useMutation({
        mutationFn: async (work: () => Promise<unknown>) => work(),
        onSuccess: () => setDeleting(null),
        onError: failure => {
            toast.add({ type: 'error', title: formatApiError(failure) })
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: imageDesignsKey(projectId) }),
    })
    if (isPending) return <MediaLibrarySkeleton viewMode="grid" />
    if (error !== null)
        return (
            <EmptyState
                className="mt-6"
                description={formatApiError(error)}
                title={m.media_action_failed()}
                action={
                    <Button type="button" variant="outline" onClick={() => void refetch()}>
                        {m.common_retry()}
                    </Button>
                }
            />
        )
    if (designs.length === 0)
        return (
            <EmptyState
                className="mt-6"
                description={m.image_designs_empty_description()}
                illustration="image"
                title={m.image_designs_empty_title()}
            />
        )

    const wanted = foldSearchText(search.trim())
    const shown = designs
        .filter(({ name }) => foldSearchText(name).includes(wanted))
        .filter(({ isTemplate }) => kind === 'all' || isTemplate === (kind === 'template'))
        .toSorted(SORTS[sort][1])
    const filters: FilterGroup[] = [
        {
            anyValue: 'all',
            id: 'kind',
            label: m.media_filter_type(),
            onChange: ([value]) => setKind(value ?? 'all'),
            options: [
                { label: m.media_filter_all_types(), value: 'all' },
                { label: m.image_designs_title(), value: 'design' },
                { label: m.image_templates_label(), value: 'template' },
            ],
            selected: [kind],
        },
    ]

    return (
        <section aria-label={m.image_designs_title()} data-image-designs="true">
            <div
                role="search"
                aria-label={m.image_designs_search_label()}
                className="mb-4 grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-0 basis-full page-sm:w-80 page-sm:flex-none page-sm:basis-auto">
                        <MagnifierIcon
                            aria-hidden="true"
                            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                        />
                        <Input
                            type="search"
                            aria-label={m.image_designs_search_label()}
                            placeholder={m.image_designs_search_label()}
                            value={search}
                            className="h-8 ps-9 text-sm"
                            onChange={event => setSearch(event.target.value)}
                        />
                    </div>
                    <div className="flex items-center gap-1">
                        <FilterMenu groups={filters} />
                        <SortMenu
                            onChange={value => setSort(value as keyof typeof SORTS)}
                            options={Object.entries(SORTS).map(([value, [label]]) => ({
                                label: label(),
                                value,
                            }))}
                            value={sort}
                        />
                    </div>
                </div>
                <div className="empty:hidden">
                    <ActiveFilters groups={filters} />
                </div>
            </div>
            {shown.length === 0 ? (
                <EmptyState
                    description={null}
                    icon={<MagnifierIcon aria-hidden="true" />}
                    layout="compact"
                    title={m.image_designs_no_results()}
                />
            ) : (
                <ul className={`grid gap-3 ${mediaLibraryGridClass('grid')}`}>
                    {shown.map(design => (
                        <li
                            key={design.id}
                            className="group relative min-w-0 rounded-md bg-surface-raised p-2">
                            <button
                                type="button"
                                className="grid w-full gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => onOpen(design, design.isTemplate)}>
                                <DesignPicture
                                    design={design}
                                    className="aspect-[4/3] w-full rounded-sm"
                                />
                                <span className="grid min-h-10 min-w-0 content-center pe-9">
                                    <span className="truncate text-sm font-medium" dir="auto">
                                        {design.name}
                                    </span>
                                    {design.isTemplate ? (
                                        <span className="text-xs text-muted-foreground">
                                            {m.image_template_label()}
                                        </span>
                                    ) : null}
                                </span>
                            </button>
                            <DropdownMenu>
                                <DropdownMenuTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            tooltip={false}
                                            label={`${m.image_design_actions_label()}, ${design.name}`}
                                            className="absolute end-2 bottom-3"
                                        />
                                    }>
                                    <MenuDotsIcon aria-hidden="true" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="min-w-48">
                                    {design.isTemplate ? (
                                        <DropdownMenuItem onClick={() => onOpen(design, false)}>
                                            {m.image_template_edit_label()}
                                        </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuItem
                                        onClick={() =>
                                            change.mutate(() =>
                                                setImageTemplate(
                                                    projectId,
                                                    design,
                                                    !design.isTemplate
                                                )
                                            )
                                        }>
                                        {design.isTemplate
                                            ? m.image_template_undo_label()
                                            : m.image_template_make_label()}
                                    </DropdownMenuItem>
                                    {design.hasPrevious ? (
                                        <DropdownMenuItem
                                            onClick={() =>
                                                change.mutate(() =>
                                                    undoImageDesign(projectId, design)
                                                )
                                            }>
                                            {m.image_design_undo_label()}
                                        </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuItem
                                        variant="destructive"
                                        onClick={() => setDeleting(design)}>
                                        {m.common_delete()}
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </li>
                    ))}
                </ul>
            )}
            <Dialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
                <DialogContent size="confirm" showCloseButton={false}>
                    <DialogHeader>
                        <DialogTitle>{m.image_design_delete_title()}</DialogTitle>
                        <DialogDescription>{m.image_design_delete_description()}</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button type="button" variant="ghost" onClick={() => setDeleting(null)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={change.isPending}
                            onClick={() => {
                                const design = deleting
                                if (design)
                                    change.mutate(() => deleteImageDesign(projectId, design.id))
                            }}>
                            {m.common_delete()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </section>
    )
}
