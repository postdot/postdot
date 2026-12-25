import { useState } from 'react'

import { isAuthenticationError } from '../lib/api'
import { askName } from '../lib/ask'
import {
    changeImage,
    identityRefusal,
    isWebAddress,
    setWebsite,
    typedWebsite,
    type Identity,
    type IdentityTarget,
    type ImageChange,
} from '../lib/identity'
import { mediaPermissionDeniedKey } from '../lib/media-attachments'
import { chooseFromPhone } from '../lib/phone-media'
import { invalidateProjectQueries } from '../lib/query-cache'
import { useApp } from '../lib/state'
import type { MenuItem } from './primitives/menu-types'
import { showToast } from './Toast'

/** The picture and the website of a channel, a project or a workspace, changed from a menu as they are asked. */
export function useIdentityImage(onChanged?: () => Promise<void>) {
    const { say, t, client, expireSession } = useApp()
    const [busy, setBusy] = useState(false)

    async function run(
        target: IdentityTarget,
        work: () => Promise<void>,
        kind?: ImageChange['kind']
    ) {
        if (busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(identityRefusal(caught, kind)))
        } finally {
            // Refused because it changed elsewhere, the next try starts from what it is now.
            if (target.kind !== 'workspace') invalidateProjectQueries(target.projectId)
            await onChanged?.().catch(() => undefined)
            setBusy(false)
        }
    }

    const change = (target: IdentityTarget, next: ImageChange) =>
        run(
            target,
            async () => {
                await changeImage(client!, target, next)
            },
            next.kind
        )

    async function upload(target: IdentityTarget) {
        const answer = await chooseFromPhone(true)
        if (answer.kind === 'failed') return showToast(t('pub_action_failed'))
        if (answer.kind === 'refused')
            return showToast(t(mediaPermissionDeniedKey(answer.canAskAgain)))
        if (answer.kind === 'left') return
        await run(
            target,
            async () => {
                // Drawing needs Skia, which nothing else on these pages does.
                const { avatarFrom } = await import('../lib/identity-picture')
                const base64 = await avatarFrom(answer.assets[0]!.uri)
                await changeImage(client!, target, { kind: 'upload', base64 })
            },
            'upload'
        )
    }

    const askAddress = (
        title: string,
        value: string,
        allowEmpty: boolean,
        onAddress: (typed: string) => void
    ) =>
        askName(
            {
                title,
                value,
                placeholder: 'https://',
                keyboardType: 'url',
                maxLength: 2048,
                allowEmpty,
                yes: say('common_save'),
                no: t('common_cancel'),
                validate: typed => {
                    const address = typedWebsite(typed)
                    return address === null || isWebAddress(address)
                        ? null
                        : say('identity_error_url')
                },
            },
            onAddress
        )

    /** Emptied, the project or channel has no website. A new one brings its icon when it can. */
    const askWebsite = (target: IdentityTarget, current: Identity) =>
        askAddress(say('identity_website'), current.websiteUrl ?? '', true, typed => {
            const address = typedWebsite(typed)
            if (address === (current.websiteUrl ?? null)) return
            void run(target, async () => {
                const saved = await setWebsite(client!, target, address)
                if (address !== null && !saved.imageUrl) showToast(say('identity_icon_unavailable'))
            })
        })

    const imageGroups = (
        target: IdentityTarget,
        current: Identity
    ): readonly (readonly MenuItem[])[] => [
        [
            {
                id: 'image-upload',
                icon: 'upload',
                label: say('identity_upload'),
                onPress: () => void upload(target),
            },
            {
                id: 'image-url',
                icon: 'link',
                label: say('identity_from_url'),
                onPress: () =>
                    askAddress(say('identity_image_url'), '', false, typed => {
                        const url = typedWebsite(typed)
                        if (url !== null) void change(target, { kind: 'url', url })
                    }),
            },
            ...(current.websiteUrl
                ? [
                      {
                          id: 'image-icon',
                          icon: 'gallery' as const,
                          label: say('identity_use_icon'),
                          onPress: () => void change(target, { kind: 'favicon' }),
                      },
                  ]
                : []),
        ],
        current.imageUrl
            ? [
                  {
                      id: 'image-default',
                      icon: 'restart',
                      label: say('identity_use_default'),
                      onPress: () => void change(target, { kind: 'remove' }),
                  },
              ]
            : [],
    ]

    return { busy, imageGroups, askWebsite }
}
