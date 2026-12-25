import { Button } from '@postdot/ui/components/button'
import { ButtonGroup, ButtonGroupSeparator } from '@postdot/ui/components/button-group'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Tabs, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { toast } from '@postdot/ui/components/toast'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CameraIcon } from '@solar-icons/react/linear/camera'
import { GalleryEditIcon } from '@solar-icons/react/linear/gallery-edit'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { PaletteIcon } from '@solar-icons/react/linear/palette'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { PageFrame } from '@/components/page-frame'
import { ApiError, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { imageDesignsKey, openImageDesignFile } from '@/lib/image-designs'
import * as m from '@/paraglide/messages.js'

export function MediaLibraryPage() {
    useLanguage()
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/media' })
    const { assetId, designId, view } = useSearch({ from: '/dashboard/projects/$projectId/media' })
    const { project, projectRole, access } = useProjectDashboard()
    const [headerAction, setHeaderAction] = useState<HTMLDivElement | null>(null)
    const readOnly = projectRole === 'viewer' || access.status !== 'confirmed'
    const queryClient = useQueryClient()
    // A link to a design opens it over the place it is kept in.
    const showDesigns = !readOnly && (view === 'designs' || designId !== undefined)
    const show = (next: 'files' | 'designs') =>
        void navigate({ search: next === 'designs' ? { view: 'designs' } : {}, replace: true })
    const designFile = useRef<HTMLInputElement>(null)
    const openFile = useMutation({
        mutationFn: (file: File) => openImageDesignFile(project.id, file),
        onSuccess: () => {
            toast.add({ type: 'success', title: m.image_design_opened_message() })
            void queryClient.invalidateQueries({ queryKey: imageDesignsKey(project.id) })
            show('designs')
        },
        onError: error => {
            toast.add({
                type: 'error',
                title:
                    error instanceof ApiError && error.code === 'image_design_invalid'
                        ? m.image_design_unreadable_error()
                        : formatApiError(error),
            })
        },
    })

    return (
        <PageFrame
            title={m.media_title()}
            action={readOnly ? undefined : <div ref={setHeaderAction} />}>
            <input
                ref={designFile}
                type="file"
                hidden
                accept=".postdot"
                data-design-file="true"
                onChange={event => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) openFile.mutate(file)
                }}
            />
            <section className="w-full">
                {readOnly ? null : (
                    <Tabs
                        className="mb-4 max-w-full"
                        value={showDesigns ? 'designs' : 'files'}
                        onValueChange={value => show(value === 'designs' ? 'designs' : 'files')}>
                        <TabsList aria-label={m.media_title()} variant="line">
                            <TabsTrigger value="files">{m.media_files_tab()}</TabsTrigger>
                            <TabsTrigger value="designs">{m.image_designs_title()}</TabsTrigger>
                        </TabsList>
                    </Tabs>
                )}
                <MediaAttachmentPicker
                    onError={access.reportRefusal}
                    emptyDescription={m.media_empty_description()}
                    projectId={project.id}
                    inspectAssetId={assetId}
                    inspectDesignId={designId}
                    showDesigns={showDesigns}
                    onDesignCreated={() => show('designs')}
                    onInspectClose={() => {
                        if (assetId || designId) show(designId ? 'designs' : 'files')
                    }}
                    renderHeader={({
                        disabled,
                        onCreateImage,
                        onImport,
                        onImportFromUrl,
                        onTakePhoto,
                        uploading,
                        view,
                    }) =>
                        headerAction
                            ? createPortal(
                                  readOnly || view === 'trash' ? null : (
                                      <div className="flex items-center gap-2">
                                          {onCreateImage ? (
                                              <Button
                                                  type="button"
                                                  variant={showDesigns ? 'default' : 'secondary'}
                                                  disabled={disabled}
                                                  aria-label={m.media_source_blank_image_label()}
                                                  data-media-image-editor-create="true"
                                                  className="shadow-none"
                                                  onClick={onCreateImage}>
                                                  <GalleryEditIcon aria-hidden="true" />
                                                  <span className="max-page-sm:sr-only">
                                                      {m.media_source_blank_image_label()}
                                                  </span>
                                              </Button>
                                          ) : null}
                                          {showDesigns ? (
                                              <Button
                                                  type="button"
                                                  variant="secondary"
                                                  disabled={disabled || openFile.isPending}
                                                  className="order-first shadow-none"
                                                  onClick={() => designFile.current?.click()}>
                                                  <PaletteIcon aria-hidden="true" />
                                                  {m.image_design_open_label()}
                                              </Button>
                                          ) : onImportFromUrl || onTakePhoto ? (
                                              <ButtonGroup>
                                                  <Button
                                                      type="button"
                                                      disabled={disabled}
                                                      className="border-e-0 shadow-none focus-visible:border-e"
                                                      onClick={onImport}>
                                                      <UploadIcon aria-hidden="true" />
                                                      {uploading === null
                                                          ? m.media_import()
                                                          : m.media_uploading({
                                                                filename: uploading,
                                                            })}
                                                  </Button>
                                                  <ButtonGroupSeparator
                                                      className={`bg-[color-mix(in_srgb,var(--action)_80%,var(--action-foreground))] ${
                                                          disabled ? 'opacity-50' : ''
                                                      }`}
                                                  />
                                                  <DropdownMenu>
                                                      <DropdownMenuTrigger
                                                          render={
                                                              <IconButton
                                                                  type="button"
                                                                  size="icon"
                                                                  variant="default"
                                                                  disabled={disabled}
                                                                  label={m.media_import_more_options()}
                                                                  data-media-import-menu-trigger="true"
                                                                  className="h-auto min-h-8 shadow-none aria-expanded:bg-action/90">
                                                                  <AltArrowDownIcon aria-hidden="true" />
                                                              </IconButton>
                                                          }
                                                      />
                                                      <DropdownMenuContent align="end">
                                                          {onImportFromUrl ? (
                                                              <DropdownMenuItem
                                                                  disabled={disabled}
                                                                  data-media-import-menu-item="url"
                                                                  onClick={onImportFromUrl}>
                                                                  <LinkIcon aria-hidden="true" />
                                                                  {m.media_import_from_url()}
                                                              </DropdownMenuItem>
                                                          ) : null}
                                                          {onTakePhoto ? (
                                                              <DropdownMenuItem
                                                                  disabled={disabled}
                                                                  data-media-import-menu-item="webcam"
                                                                  onClick={onTakePhoto}>
                                                                  <CameraIcon aria-hidden="true" />
                                                                  {m.media_import_take_photo()}
                                                              </DropdownMenuItem>
                                                          ) : null}
                                                          <DropdownMenuItem
                                                              disabled={
                                                                  disabled || openFile.isPending
                                                              }
                                                              onClick={() =>
                                                                  designFile.current?.click()
                                                              }>
                                                              <PaletteIcon aria-hidden="true" />
                                                              {m.image_design_open_label()}
                                                          </DropdownMenuItem>
                                                      </DropdownMenuContent>
                                                  </DropdownMenu>
                                              </ButtonGroup>
                                          ) : (
                                              <Button
                                                  type="button"
                                                  disabled={disabled}
                                                  className="shadow-none"
                                                  onClick={onImport}>
                                                  <UploadIcon aria-hidden="true" />
                                                  {uploading === null
                                                      ? m.media_import()
                                                      : m.media_uploading({
                                                            filename: uploading,
                                                        })}
                                              </Button>
                                          )}
                                      </div>
                                  ),
                                  headerAction
                              )
                            : null
                    }
                    readOnly={readOnly}
                    selectionMode="manage"
                    value={[]}
                    onChange={ignoreMediaSelection}
                />
            </section>
        </PageFrame>
    )
}

function ignoreMediaSelection() {}
