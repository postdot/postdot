import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'

import { currentEditing } from '../lib/image-editing'
import { ImageEditorScreen } from '../screens/ImageEditorScreen'

export default function ImageEditor() {
    const router = useRouter()
    const [session] = useState(currentEditing)
    // Leaving any other way than by saving gives nothing back.
    useEffect(() => () => session?.finish(null), [session])
    // A link cannot open the editor: it always works for the screen that asked.
    useEffect(() => {
        if (session === null) router.replace('/(tabs)')
    }, [session, router])
    if (session === null) return null
    return (
        <ImageEditorScreen
            source={session.source}
            onClose={() => router.back()}
            onSaved={saved => {
                session.finish(saved)
                router.back()
            }}
        />
    )
}
