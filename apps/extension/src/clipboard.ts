/** The clipboard takes one picture at a time, and only as PNG. A GIF would lose its movement. */
export const isCopyable = (picture: Blob) =>
    picture.type.startsWith('image/') && !/^image\/(?:gif|svg)/.test(picture.type)

async function asPng(picture: Blob): Promise<Blob> {
    if (picture.type === 'image/png') return picture
    const bitmap = await createImageBitmap(picture)
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    bitmap.close()
    return canvas.convertToBlob({ type: 'image/png' })
}

export async function copyPicture(picture: Blob): Promise<void> {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(picture) })])
}

export async function copyText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text)
}
