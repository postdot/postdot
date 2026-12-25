import { Directory, File } from 'expo-file-system'

/** Closing the phone's own picker is an answer, not a failure. */
const isDismissal = (caught: unknown): boolean =>
    caught instanceof Error && /cancell?ed by the user/iu.test(caught.message)

/** Writes a text in a folder the person picks. False when they closed the picker. */
export async function saveToFolder(name: string, mimeType: string, text: string): Promise<boolean> {
    try {
        const folder = await Directory.pickDirectoryAsync()
        folder.createFile(name, mimeType).write(text)
        return true
    } catch (caught) {
        if (isDismissal(caught)) return false
        throw caught
    }
}

/** One text file of the phone, or null when the picker was closed. */
export async function pickTextFile(
    mimeTypes: string[],
    maxBytes: number
): Promise<{ readonly name: string; readonly text: string | 'too_large' } | null> {
    const picked = await File.pickFileAsync({ mimeTypes })
    if (picked.canceled) return null
    const { name, size } = picked.result
    return { name, text: size > maxBytes ? 'too_large' : await picked.result.text() }
}
