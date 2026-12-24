import { useRouter } from 'expo-router'
import { useState } from 'react'

import { editImage } from '../../lib/image-editing'
import { useApp } from '../../lib/state'
import { SolarIcon, type IconName } from '../Icon'
import { IdeaCaptureSheet } from '../idea-capture-sheet'
import { BottomSheet } from '../primitives/BottomSheet'
import { SettingsRow } from '../primitives/SettingsRow'

/** What the middle of the tab bar makes: a post, a picture to start from, a design, or an idea. */
export function CreateSheet({
    visible,
    onClose,
}: {
    readonly visible: boolean
    readonly onClose: () => void
}) {
    const { say, theme } = useApp()
    const router = useRouter()
    const [ideaOpen, setIdeaOpen] = useState(false)
    const row = (icon: IconName, label: string, onPress: () => void) => (
        <SettingsRow
            icon={<SolarIcon name={icon} color={theme.ink} size={24} />}
            label={label}
            showChevron={false}
            onPress={() => {
                onClose()
                onPress()
            }}
        />
    )
    return (
        <>
            <BottomSheet visible={visible} onClose={onClose} title={say('common_create')}>
                {row('pen', say('nav_new_publication'), () => router.push('/compose'))}
                {row('camera', say('media_webcam_title'), () =>
                    router.push({ pathname: '/compose', params: { start: 'camera' } })
                )}
                {row(
                    'gallery',
                    say('media_source_blank_image_label'),
                    () => void editImage({ kind: 'blank' })
                )}
                {row('lightbulb', say('ideas_capture_label'), () => setIdeaOpen(true))}
            </BottomSheet>
            <IdeaCaptureSheet visible={ideaOpen} onClose={() => setIdeaOpen(false)} />
        </>
    )
}
