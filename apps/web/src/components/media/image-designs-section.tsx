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
import { toast } from '@postdot/ui/components/toast'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { DesignPicture } from '@/components/image-editor/panels/design-starts'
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
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

/** What fits on one row of a wide page: the rest is one press away. */
const SHOWN = 6

/** The designs of the project, apart from its pictures. Nothing shows until there is one. */
export function ImageDesignsSection({
    projectId,
    onOpen,
}: {
    readonly projectId: string
    readonly onOpen: (design: ImageDesign, asCopy: boolean) => void
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const { data: designs = [] } = useImageDesigns(projectId)
    const [all, setAll] = useState(false)
    const [deleting, setDeleting] = useState<ImageDesign | null>(null)
    const change = useMutation({
        mutationFn: async (work: () => Promise<unknown>) => work(),
        onSuccess: () => setDeleting(null),
        onError: error => {
            toast.add({ type: 'error', title: formatApiError(error) })
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: imageDesignsKey(projectId) }),
    })
    if (designs.length === 0) return null

    return (
        <section
            aria-labelledby="image-designs"
            data-image-designs="true"
            className="mb-6 grid gap-3">
            <div className="flex h-8 items-center justify-between">
                <h2 id="image-designs" className="text-sm font-medium">
                    {m.image_designs_title()}
                </h2>
                {designs.length > SHOWN ? (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-expanded={all}
                        onClick={() => setAll(!all)}>
                        {all
                            ? m.media_failed_uploads_show_less()
                            : m.media_failed_uploads_show_more({
                                  count: formatMessageNumber(designs.length - SHOWN),
                              })}
                    </Button>
                ) : null}
            </div>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
                {(all ? designs : designs.slice(0, SHOWN)).map(design => (
                    <li key={design.id} className="group relative min-w-0">
                        <button
                            type="button"
                            className="grid w-full gap-2 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => onOpen(design, design.isTemplate)}>
                            <DesignPicture
                                design={design}
                                className="aspect-[4/3] w-full rounded-lg"
                            />
                            <span className="grid min-w-0 pe-9">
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
                                        className="absolute end-0 bottom-0"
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
                                            setImageTemplate(projectId, design, !design.isTemplate)
                                        )
                                    }>
                                    {design.isTemplate
                                        ? m.image_template_undo_label()
                                        : m.image_template_make_label()}
                                </DropdownMenuItem>
                                {design.hasPrevious ? (
                                    <DropdownMenuItem
                                        onClick={() =>
                                            change.mutate(() => undoImageDesign(projectId, design))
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
