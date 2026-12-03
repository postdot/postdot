import { parseQuoteUrl, QUOTE_URL_PATH } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { HeartIcon } from '@solar-icons/react/linear/heart'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { RepeatIcon } from '@solar-icons/react/linear/repeat'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { Suspense, type ReactNode } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { CopyableText, MediaCopyTools } from '@/components/preview-copy'
import { PublicationArticleBody } from '@/components/publication-article-body'
import { PublicationDiscordBody } from '@/components/publication-discord-body'
import type { Channel, ChannelListItem, MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { mediaPreviewSizes } from '@/lib/media-image-sources'
import { getNativePlatform } from '@/lib/native-presentation'
import { getDraftPreviewModel } from '@/lib/publication-preview'
import type { MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

interface PublicationDraftPreviewProps {
    readonly channel: Channel | undefined
    readonly execution: ChannelListItem['execution']
    readonly className?: string
    readonly media: readonly MediaReference[]
    readonly mediaSelections?: readonly MediaSelection[]
    readonly postContent: string
    readonly postTitle: string
    readonly poll?: unknown
    readonly target?: Readonly<Record<string, unknown>>
    readonly targetContent?: string
    /**
     * The channel is published by hand: every text block and media item offers its copy
     * action, so the preview is also what the person copies from (ISSUE-208).
     */
    readonly copyable?: boolean
}

export function PublicationDraftPreview({
    channel,
    execution,
    className,
    media,
    mediaSelections,
    postContent,
    postTitle,
    targetContent,
    target,
    poll: pollValue,
    copyable = false,
}: PublicationDraftPreviewProps) {
    useLanguage()

    if (channel === undefined) return null

    const platform = getNativePlatform(execution)
    const preview = getDraftPreviewModel({
        postContent,
        postTitle,
        platform,
        targetContent,
    })

    const definition = providerRegistry.forExecution(execution)
    const thread =
        target &&
        definition?.fields?.some(field => field.path === '/thread' && field.supports({ execution }))
            ? Array.isArray(target.thread)
                ? target.thread.filter(
                      (item): item is { text: string } =>
                          !!item && typeof item === 'object' && typeof item.text === 'string'
                  )
                : []
            : []
    const quote =
        target &&
        definition?.fields?.some(
            field => field.path === QUOTE_URL_PATH && field.supports({ execution })
        )
            ? parseQuoteUrl(target.quoteUrl)
            : null
    const quoteAuthor = quote ? (definition?.quote?.author(quote) ?? null) : null
    const professional = definition?.preview.layout === 'professional'
    const ProviderMedia = definition?.preview.Media
    const Footer = definition?.preview.Footer
    const Poll = definition?.preview.Poll
    const article = definition?.preview.layout === 'article'
    const message = definition?.preview.layout === 'message'
    const devtoTags =
        article && platform === 'devto' && Array.isArray(target?.tags)
            ? target.tags.filter(
                  (item): item is string => typeof item === 'string' && item.trim() !== ''
              )
            : []
    const devtoSeries =
        article &&
        platform === 'devto' &&
        typeof target?.series === 'string' &&
        target.series.trim() !== ''
            ? target.series.trim()
            : null
    const devtoDraft = article && platform === 'devto' && target?.published === false
    const wideContent = definition?.preview.mosaic === 'tight'
    const social = definition !== undefined && !article && !message
    const accountDriven = definition?.preview.accountDriven ?? false
    // ADR-103 §8: the preview speaks as the channel itself and never invents people,
    // ages or engagement.
    const authorName = channel.name
    const compactMedia = article || !accountDriven
    const card = definition?.preview.card === true
    // Media drawn edge to edge across the card: LinkedIn, Facebook, Instagram, Telegram and
    // DEV's cover image.
    const bleedMedia = card || professional || (article && definition?.preview.mediaFirst)
    const mediaFirst = definition?.preview.mediaFirst === true
    const showActions = social && definition?.preview.actions !== false
    const menu = definition?.preview.menu ?? 'horizontal'
    const spacedMosaic =
        definition?.preview.mosaic === 'spaced' && media.length >= 2 && media.length <= 4
    const tightMosaic = wideContent && media.length >= 2 && media.length <= 4
    const fittedMosaic = spacedMosaic || tightMosaic

    const accessibilityText = (asset: MediaReference) =>
        mediaSelections?.find(selection => selection.assetId === asset.asset.id)
            ?.accessibilityText ??
        asset.asset.defaultAccessibilityText ??
        ''
    // An image or a video is a block: as a flex box it loses its own height.
    const mediaDisplay = (asset: MediaReference) =>
        ['image', 'video'].includes(readyRepresentation(asset)?.family ?? '')
            ? 'block'
            : 'flex items-center justify-center text-xs font-medium uppercase text-muted-foreground'
    const renderDefaultMedia = () => {
        if (media.length === 0) return null
        const spaced =
            !bleedMedia && (preview.hasText || (preview.showTitle && preview.title !== ''))
        if (media.length === 1) {
            // One image keeps its own shape, as every platform draws it: across the card on
            // card platforms, in the platform's frame under the text elsewhere.
            const asset = media[0]!
            return (
                <div
                    data-publication-preview-media="true"
                    className={cn(
                        'group/copy relative min-w-0 overflow-hidden',
                        spaced && !mediaFirst ? 'mt-3' : '',
                        bleedMedia
                            ? 'w-full'
                            : cn('w-full', definition?.preview.mediaClassName ?? 'rounded-lg')
                    )}>
                    <MediaPreview
                        playable
                        sizes={mediaPreviewSizes}
                        alt={accessibilityText(asset)}
                        projectId={asset.asset.projectId}
                        asset={asset}
                        representation={readyRepresentation(asset)}
                        className={cn(
                            mediaDisplay(asset),
                            article && mediaFirst
                                ? 'aspect-[1000/420] w-full object-cover'
                                : bleedMedia
                                  ? 'h-auto max-h-[560px] w-full object-cover'
                                  : compactMedia
                                    ? 'h-auto max-h-60 w-full object-cover'
                                    : 'h-auto max-h-[510px] w-full object-cover'
                        )}
                    />
                    {copyable ? (
                        <MediaCopyTools
                            asset={asset}
                            accessibilityText={accessibilityText(asset)}
                        />
                    ) : null}
                </div>
            )
        }
        return (
            <div
                data-publication-preview-media="true"
                className={`${spaced && !mediaFirst ? 'mt-3' : ''} grid min-w-0 ${tightMosaic ? 'gap-0.5' : spacedMosaic ? 'gap-1' : bleedMedia ? 'gap-0.5' : 'gap-2'} ${tightMosaic ? 'aspect-[3/2]' : spacedMosaic && media.length < 4 ? 'aspect-[2/1]' : ''} ${(fittedMosaic && media.length === 3) || (tightMosaic && media.length === 4) ? 'grid-rows-2' : ''} grid-cols-2`}>
                {media.map((asset, index) => (
                    <div
                        key={`${asset.asset.id}-${index}`}
                        className={cn(
                            'group/copy relative min-h-0 min-w-0 overflow-hidden bg-surface-inset',
                            fittedMosaic && media.length === 3 && index === 0 ? 'row-span-2' : '',
                            spacedMosaic && media.length === 4 ? 'aspect-[3/2]' : '',
                            bleedMedia ? '' : 'rounded-md'
                        )}>
                        <MediaPreview
                            playable
                            sizes={mediaPreviewSizes}
                            alt={accessibilityText(asset)}
                            projectId={asset.asset.projectId}
                            asset={asset}
                            representation={readyRepresentation(asset)}
                            className={cn(
                                mediaDisplay(asset),
                                'w-full',
                                compactMedia && !bleedMedia
                                    ? 'h-28 object-cover'
                                    : fittedMosaic
                                      ? 'h-full object-cover'
                                      : 'aspect-[4/3] object-cover'
                            )}
                        />
                        {copyable ? (
                            <MediaCopyTools
                                asset={asset}
                                accessibilityText={accessibilityText(asset)}
                            />
                        ) : null}
                    </div>
                ))}
            </div>
        )
    }
    const mediaPart = ProviderMedia ? (
        <Suspense fallback={renderDefaultMedia()}>
            <ProviderMedia
                media={media}
                mediaSelections={mediaSelections}
                target={target}
                renderFallback={renderDefaultMedia}
            />
        </Suspense>
    ) : (
        renderDefaultMedia()
    )

    const postBody = (
        <>
            {devtoDraft || devtoSeries ? (
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {devtoDraft ? (
                        <span className="rounded bg-surface-inset px-1.5 py-0.5 font-medium">
                            {m.publication_preview_devto_draft()}
                        </span>
                    ) : null}
                    {devtoSeries ? (
                        <span>{m.publication_preview_devto_series({ series: devtoSeries })}</span>
                    ) : null}
                </div>
            ) : null}
            {preview.showTitle && preview.title !== '' ? (
                <CopyableText
                    action="copy-title"
                    label={m.manual_kit_copy_title()}
                    text={copyable ? preview.title : undefined}>
                    <h2 className="break-words text-2xl font-bold leading-tight tracking-tight">
                        {preview.title}
                    </h2>
                </CopyableText>
            ) : null}
            {devtoTags.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
                    {devtoTags.map((tag, index) => (
                        <li key={`${tag}-${index}`}>#{tag}</li>
                    ))}
                </ul>
            ) : null}

            {preview.hasText ? (
                <CopyableText
                    action="copy-text"
                    label={m.manual_kit_copy_text()}
                    text={copyable ? preview.body : undefined}>
                    {article ? (
                        <PublicationArticleBody body={preview.body} />
                    ) : message ? (
                        <PublicationDiscordBody body={preview.body} />
                    ) : (
                        <p
                            data-publication-preview-content="true"
                            className={`${preview.showTitle && preview.title !== '' ? 'mt-3' : ''} whitespace-pre-wrap break-words text-sm ${professional ? 'leading-5' : 'leading-6'}`}>
                            {definition?.preview.captionAuthor ? (
                                <span className="me-1.5 font-semibold">{authorName}</span>
                            ) : null}
                            {preview.body}
                        </p>
                    )}
                </CopyableText>
            ) : null}

            {Poll ? <Poll poll={pollValue} /> : null}
            {bleedMedia ? null : mediaPart}

            {quote ? (
                // The platform embeds the quoted post as a card under the new text.
                // Postdot does not fetch it here, so the card names it by its link.
                <a
                    href={quote.href}
                    target="_blank"
                    rel="noreferrer"
                    data-quote-preview
                    className={cn(
                        'mt-3 block min-w-0 border border-border px-3 py-2.5 transition-colors hover:bg-muted/40',
                        professional ? 'rounded-sm' : 'rounded-xl'
                    )}>
                    <span className="block text-xs text-muted-foreground">{m.quote_preview()}</span>
                    {quoteAuthor ? (
                        <span className="block truncate text-sm font-semibold">{quoteAuthor}</span>
                    ) : null}
                    <span className="block truncate text-xs text-muted-foreground">
                        {quote.hostname}
                        {quote.pathname}
                    </span>
                </a>
            ) : null}

            {!preview.hasText && media.length === 0 ? (
                <div
                    data-publication-preview-empty="true"
                    aria-hidden="true"
                    className="space-y-2 py-4">
                    <div
                        className={cn(
                            'h-2 w-4/5 rounded',
                            professional ? 'bg-[#e5e9ec]' : 'bg-surface-inset'
                        )}
                    />
                    <div
                        className={cn(
                            'h-2 w-3/5 rounded',
                            professional ? 'bg-[#e5e9ec]' : 'bg-surface-inset'
                        )}
                    />
                </div>
            ) : null}
        </>
    )
    const headerMenu =
        !social || menu === 'none' ? null : menu === 'vertical' ? (
            <MenuDotsVerticalIcon
                aria-hidden="true"
                className={cn('size-5', professional ? 'text-[#666c72]' : 'text-muted-foreground')}
            />
        ) : (
            <MenuDotsIcon
                aria-hidden="true"
                className={cn('size-5', professional ? 'text-[#666c72]' : 'text-muted-foreground')}
            />
        )
    const socialActions = Footer ? (
        <Footer />
    ) : (
        <>
            <FeedPreviewGlyph profile={platform} action="reply" />
            <FeedPreviewGlyph profile={platform} action="repost" />
            <FeedPreviewGlyph profile={platform} action="like" />
            <FeedPreviewGlyph profile={platform} action="share" />
        </>
    )
    // X, Bluesky and Mastodon draw a self-thread as one conversation: the first post with its
    // actions, then each reply under it, avatars joined by the thread line.
    const threadLayout = social && !professional && thread.length > 0

    return (
        <section
            data-publication-draft-preview="true"
            aria-label={m.publication_new_preview()}
            className={cn('min-w-0', className)}>
            <article
                data-preview-platform={platform}
                className={cn(
                    'min-w-0 overflow-hidden bg-surface-raised shadow-surface',
                    definition ? 'font-[Arial,sans-serif]' : undefined,
                    professional
                        ? 'rounded-lg border border-[#e8e8e8] bg-white text-[#1f2328] dark:border-[#38434f] dark:bg-[#1b1f23] dark:text-[#e9e9e9] [&_.text-muted-foreground]:text-[#60666f] dark:[&_.text-muted-foreground]:text-[#b0b7bf]'
                        : message
                          ? 'rounded-md bg-white text-[#313338] dark:bg-[#313338] dark:text-[#dbdee1] [&_.text-muted-foreground]:text-[#60666f] dark:[&_.text-muted-foreground]:text-[#b5bac1]'
                          : article
                            ? 'rounded-md bg-white text-[#171717] dark:bg-[#171717] dark:text-[#f5f5f5] [&_.text-muted-foreground]:text-[#575757] dark:[&_.text-muted-foreground]:text-[#a3a3a3]'
                            : 'rounded-lg'
                )}>
                {threadLayout ? (
                    // Every message of a self-thread is a post of its own on the platform, with
                    // its menu and its action row (UX-774).
                    <ol data-thread-preview aria-label={m.thread_title()} className="px-4 pt-4">
                        <li className="flex gap-3" data-thread-first>
                            <ThreadGutter channel={channel} continues />
                            <div className="min-w-0 flex-1 pb-4">
                                <ThreadAuthor name={authorName} menu={headerMenu} />
                                <div className="mt-0.5">{postBody}</div>
                                <ThreadActions>{socialActions}</ThreadActions>
                            </div>
                        </li>
                        {thread.map((reply, index) => (
                            <li key={index} className="flex gap-3" data-thread-message={index + 2}>
                                <ThreadGutter
                                    channel={channel}
                                    continues={index < thread.length - 1}
                                />
                                <div className="min-w-0 flex-1 pb-4">
                                    <ThreadAuthor name={authorName} menu={headerMenu} />
                                    <CopyableText
                                        action={`copy-message-${index + 2}`}
                                        label={m.preview_copy_message({ number: index + 2 })}
                                        text={copyable ? reply.text : undefined}>
                                        <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6">
                                            {reply.text}
                                        </p>
                                    </CopyableText>
                                    <ThreadActions>{socialActions}</ThreadActions>
                                </div>
                            </li>
                        ))}
                    </ol>
                ) : (
                    <>
                        <header
                            className={cn(
                                'flex min-w-0 items-center gap-2.5',
                                professional
                                    ? 'px-3 pt-3 pb-1'
                                    : card
                                      ? 'px-3 py-3'
                                      : 'px-4 pt-4 pb-2'
                            )}>
                            <ChannelAvatar
                                channel={channel}
                                size={card && !professional ? 'md' : 'lg'}
                                className="rounded-full"
                            />
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold">{authorName}</p>
                            </div>
                            {headerMenu}
                        </header>

                        {mediaFirst && bleedMedia ? mediaPart : null}
                        {mediaFirst && showActions ? (
                            <div
                                aria-hidden="true"
                                data-publication-preview-social-actions
                                className={cn(
                                    'flex items-center text-muted-foreground',
                                    definition?.preview.footerClassName ?? 'gap-4 px-3 pt-3'
                                )}>
                                {socialActions}
                            </div>
                        ) : null}
                        <div
                            className={cn(
                                'min-w-0',
                                (social && !professional && !wideContent && !card) || message
                                    ? 'pl-16 pr-4 pb-4 pt-2'
                                    : professional
                                      ? 'px-3 pb-2 pt-1'
                                      : card
                                        ? mediaFirst
                                            ? 'px-3 pb-4 pt-2'
                                            : 'px-4 pb-3 pt-0'
                                        : 'px-4 pb-4 pt-2'
                            )}>
                            {postBody}
                        </div>
                        {bleedMedia && !mediaFirst ? mediaPart : null}
                        {showActions && !mediaFirst ? (
                            <div
                                aria-hidden="true"
                                data-publication-preview-social-actions
                                className={cn(
                                    'flex items-center justify-between text-muted-foreground [&_svg]:size-4',
                                    definition?.preview.footerClassName ??
                                        (card
                                            ? 'max-w-sm px-4 py-3 [&_svg]:size-5'
                                            : 'max-w-sm px-5 pb-4 pl-16 [&_svg]:size-5')
                                )}>
                                {socialActions}
                            </div>
                        ) : null}
                    </>
                )}
            </article>
        </section>
    )
}

function FeedPreviewGlyph({
    profile,
    action,
}: {
    readonly profile: string
    readonly action: 'reply' | 'repost' | 'like' | 'share'
}) {
    const definition = providerRegistry.get(profile)
    const native = definition?.glyphs?.[action]
    if (native)
        return (
            <svg aria-hidden="true" viewBox={native.viewBox} fill="currentColor">
                <path d={native.path} />
            </svg>
        )
    const Glyph = definition?.Glyph
    if (Glyph) return <Glyph action={action} />
    return action === 'reply' ? (
        <ChatRoundIcon />
    ) : action === 'repost' ? (
        <RepeatIcon />
    ) : action === 'like' ? (
        <HeartIcon />
    ) : (
        <ShareIcon />
    )
}

function ThreadGutter({
    channel,
    continues,
}: {
    readonly channel: Channel
    readonly continues: boolean
}) {
    return (
        <div className="flex w-10 shrink-0 flex-col items-center">
            <ChannelAvatar channel={channel} size="lg" className="rounded-full" />
            {continues ? (
                <span
                    aria-hidden="true"
                    data-thread-line
                    className="mt-1 -mb-1 w-0.5 flex-1 rounded-full bg-border"
                />
            ) : null}
        </div>
    )
}

function ThreadAuthor({ name, menu }: { readonly name: string; readonly menu: ReactNode }) {
    return (
        <div className="flex min-w-0 items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</p>
            {menu}
        </div>
    )
}

function ThreadActions({ children }: { readonly children: ReactNode }) {
    return (
        <div
            aria-hidden="true"
            data-publication-preview-social-actions
            className="mt-3 flex max-w-sm items-center justify-between text-muted-foreground [&_svg]:size-[1.125rem]">
            {children}
        </div>
    )
}
