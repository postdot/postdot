import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import { SetupGuideLink } from '@/components/setup-guide-link'
import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import * as m from '@/paraglide/messages.js'

interface DiscourseConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { siteUrl: string; apiUsername: string; apiKey: string; categoryId?: number }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function DiscourseConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: DiscourseConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [siteUrl, setSiteUrl] = useState('')
    const [apiUsername, setApiUsername] = useState('')
    const [apiKey, setApiKey] = useState('')
    const [categoryId, setCategoryId] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()

    function reset() {
        setSiteUrl('')
        setApiUsername('')
        setApiKey('')
        setCategoryId('')
        setError(null)
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedSiteUrl = siteUrl.trim()
        if (normalizedSiteUrl.length === 0) {
            setError(m.provider_discourse_site_url_required())
            return
        }
        const normalizedUsername = apiUsername.trim()
        if (normalizedUsername.length === 0 || /\s/u.test(normalizedUsername)) {
            setError(m.provider_discourse_api_username_required())
            return
        }
        const normalizedKey = apiKey.trim()
        if (normalizedKey.length === 0 || /\s/u.test(normalizedKey)) {
            setError(m.provider_discourse_api_key_required())
            return
        }
        const trimmedCategory = categoryId.trim()
        let normalizedCategory: number | undefined
        if (trimmedCategory.length > 0) {
            if (!/^\d+$/u.test(trimmedCategory) || Number(trimmedCategory) <= 0) {
                setError(m.provider_discourse_category_id_invalid())
                return
            }
            normalizedCategory = Number(trimmedCategory)
        }

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                siteUrl: normalizedSiteUrl,
                apiUsername: normalizedUsername,
                apiKey: normalizedKey,
                ...(normalizedCategory === undefined ? {} : { categoryId: normalizedCategory }),
            })
        )
        if (connected) {
            reset()
            setOpen(false)
        }
    }

    return (
        <>
            <Button
                className="self-end sm:self-start"
                size="sm"
                variant="outline"
                onClick={() => setOpen(true)}
                disabled={disabled || submitting}>
                <LinkIcon aria-hidden="true" />
                {reconnect
                    ? m.provider_reconnect_title({ provider: 'Discourse' })
                    : m.provider_discourse_connect_label()}
            </Button>
            <Dialog
                open={open}
                onOpenChange={nextOpen => {
                    if (submitting) return
                    setOpen(nextOpen)
                    if (!nextOpen) reset()
                }}>
                <DialogContent className="max-h-[min(42rem,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-sm overflow-x-hidden overflow-y-auto bg-background sm:max-w-sm">
                    <form
                        className="grid gap-4"
                        onSubmit={event => {
                            event.preventDefault()
                            void submit()
                        }}
                        aria-busy={submitting}>
                        <DialogHeader>
                            <DialogTitle>
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: channel.name })
                                    : m.provider_connect_title({ provider: channel.name })}
                            </DialogTitle>
                            <DialogDescription>
                                {m.provider_discourse_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="discourse" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`discourse-site-url-${channel.id}`}>
                                    {m.provider_discourse_site_url()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`discourse-site-url-${channel.id}`}
                                    autoFocus
                                    type="url"
                                    autoComplete="off"
                                    placeholder="https://meta.discourse.org"
                                    value={siteUrl}
                                    onChange={event => {
                                        setSiteUrl(event.target.value)
                                        setError(null)
                                    }}
                                    aria-describedby={`discourse-site-url-help-${channel.id}`}
                                />
                                <FieldDescription id={`discourse-site-url-help-${channel.id}`}>
                                    {m.provider_discourse_site_url_help()}
                                </FieldDescription>
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`discourse-api-username-${channel.id}`}>
                                    {m.provider_discourse_api_username()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`discourse-api-username-${channel.id}`}
                                    type="text"
                                    autoComplete="off"
                                    value={apiUsername}
                                    onChange={event => {
                                        setApiUsername(event.target.value)
                                        setError(null)
                                    }}
                                    aria-describedby={`discourse-api-username-help-${channel.id}`}
                                />
                                <FieldDescription id={`discourse-api-username-help-${channel.id}`}>
                                    {m.provider_discourse_api_username_help()}
                                </FieldDescription>
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`discourse-api-key-${channel.id}`}>
                                    {m.provider_discourse_api_key()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`discourse-api-key-${channel.id}`}
                                    type="password"
                                    autoComplete="off"
                                    value={apiKey}
                                    onChange={event => {
                                        setApiKey(event.target.value)
                                        setError(null)
                                    }}
                                    aria-describedby={`discourse-api-key-help-${channel.id}`}
                                />
                                <FieldDescription id={`discourse-api-key-help-${channel.id}`}>
                                    {m.provider_discourse_api_key_help()}
                                </FieldDescription>
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`discourse-category-id-${channel.id}`}>
                                    {m.provider_discourse_category_id()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`discourse-category-id-${channel.id}`}
                                    type="text"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    value={categoryId}
                                    onChange={event => {
                                        setCategoryId(event.target.value)
                                        setError(null)
                                    }}
                                    aria-describedby={`discourse-category-id-help-${channel.id}`}
                                />
                                <FieldDescription id={`discourse-category-id-help-${channel.id}`}>
                                    {m.provider_discourse_category_id_help()}
                                </FieldDescription>
                            </Field>
                            {error === null ? null : (
                                <p className="text-sm text-destructive" role="alert">
                                    {error}
                                </p>
                            )}
                        </div>
                        <DialogFooter className="bg-transparent">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                    reset()
                                    setOpen(false)
                                }}
                                disabled={disabled || submitting}>
                                {m.common_cancel()}
                            </Button>
                            <Button type="submit" disabled={disabled || submitting}>
                                <LinkIcon aria-hidden="true" />
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: 'Discourse' })
                                    : m.provider_discourse_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
