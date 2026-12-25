import type { LinksPageContent } from '@postdot/core'
import type { IdentityImageStore, LinksPageStore } from '@postdot/db'

import type { MediaPublicDelivery } from '../media/public-delivery'
import type { ReviewPageLocale } from '../review/copy'
import { renderLinksPage } from './page'

export interface LinksPageRendering {
    readonly projectId: string
    /** Null while nobody can open the page: it then carries its picture instead of linking to it. */
    readonly name: string | null
    readonly content: LinksPageContent
    readonly locale: ReviewPageLocale
}

/** Writes the page of a project from what is public now. The preview and visitors share it. */
export function createLinksPageRenderer(options: {
    readonly store: Pick<LinksPageStore, 'project' | 'channels' | 'posts'>
    readonly identityImages: Pick<IdentityImageStore, 'open'>
    readonly mediaDelivery?: MediaPublicDelivery
    readonly origin?: string
    readonly now?: () => number
}) {
    const { store, identityImages, mediaDelivery, origin } = options
    return async ({ projectId, name, content, locale }: LinksPageRendering): Promise<string> => {
        const project = await store.project(projectId)
        if (project === null) throw new Error('The project of a links page is gone')
        const [channels, posts] = [
            await store.channels(projectId),
            await store.posts({
                projectId,
                channelIds: content.channelIds,
                except: content.hiddenPostIds,
                held: content.pinnedPostId,
                limit: content.postCount,
            }),
        ]
        let image = project.imageSha256 === null || name === null ? null : `/l/${name}/image`
        if (project.imageSha256 !== null && name === null) {
            const stored = await identityImages.open(project.imageSha256)
            if (stored !== null)
                image = `data:${stored.contentType};base64,${Buffer.from(stored.bytes).toString('base64')}`
        }
        return renderLinksPage({
            locale,
            projectName: project.name,
            timeZone: project.timeZone,
            content,
            channels,
            posts,
            image,
            address: name === null || origin === undefined ? null : `${origin}/l/${name}`,
            pictureUrl(post) {
                if (post.picture === null || mediaDelivery === undefined) return null
                // The page only loads pictures from its own address, which also serves the API.
                const url = new URL(
                    mediaDelivery.createUrl({
                        projectId,
                        assetId: post.picture.assetId,
                        representationId: post.picture.representationId,
                    })
                )
                return `${url.pathname}${url.search}`
            },
            now: (options.now ?? Date.now)(),
        })
    }
}

export type LinksPageRenderer = ReturnType<typeof createLinksPageRenderer>
