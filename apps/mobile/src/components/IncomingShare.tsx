import { usePathname, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Text } from 'react-native'

import { invitationIn, routeOfInvitation } from '../lib/join'
import { onShare, seedComposer, takeShare, type IncomingShare as Share } from '../lib/share'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { SolarIcon } from './Icon'
import { IdeaCaptureSheet } from './idea-capture-sheet'
import { BottomSheet } from './primitives/BottomSheet'
import { SettingsRow } from './primitives/SettingsRow'
import { showToast } from './Toast'

/**
 * What another app shares becomes a post or an idea. Pictures can only be a
 * post; words are asked about, since both make sense. Signed out, the share
 * waits for the sign-in.
 */
export function IncomingShare() {
    const { say, t, theme, locale, connection, projectId } = useApp()
    const router = useRouter()
    const pathname = usePathname()
    const [share, setShare] = useState<Share | null>(null)
    const [idea, setIdea] = useState<string | null>(null)
    const ready = connection !== null && projectId !== null && pathname !== '/connect'

    useEffect(() => {
        const read = () =>
            void takeShare().then(taken => {
                if (taken === null) return
                if (taken.missed > 0) showToast(t('media_load_failed'))
                // A link received in a message lets somebody in: it is no post, signed in or not.
                const link = taken.files.length === 0 ? invitationIn(taken.text) : null
                if (link !== null) router.push(routeOfInvitation(link))
                else if (taken.text !== '' || taken.files.length > 0) setShare(taken)
            })
        read()
        return onShare(read)
    }, [])

    function compose(from: Share) {
        setShare(null)
        seedComposer({ text: from.text, files: from.files })
        // A composer already open reads what is left for it.
        if (pathname === '/compose') router.setParams({ shared: String(Date.now()) })
        else router.push({ pathname: '/compose', params: { shared: String(Date.now()) } })
    }

    const direct = ready && share !== null && share.files.length > 0
    useEffect(() => {
        if (direct) compose(share)
    }, [direct])

    return (
        <>
            <BottomSheet
                visible={ready && share !== null && !direct}
                onClose={() => setShare(null)}
                title={say('common_create')}>
                <Text
                    numberOfLines={3}
                    style={{
                        paddingHorizontal: 16,
                        paddingBottom: 8,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                        ...contentTextStyle(share?.text),
                    }}>
                    {share?.text}
                </Text>
                <SettingsRow
                    icon={<SolarIcon name="pen" color={theme.ink} size={24} />}
                    label={say('nav_new_publication')}
                    showChevron={false}
                    onPress={() => share !== null && compose(share)}
                />
                <SettingsRow
                    icon={<SolarIcon name="lightbulb" color={theme.ink} size={24} />}
                    label={say('ideas_capture_label')}
                    showChevron={false}
                    onPress={() => {
                        setIdea(share?.text ?? '')
                        setShare(null)
                    }}
                />
            </BottomSheet>
            <IdeaCaptureSheet
                visible={idea !== null}
                initialText={idea ?? ''}
                onClose={() => setIdea(null)}
            />
        </>
    )
}
