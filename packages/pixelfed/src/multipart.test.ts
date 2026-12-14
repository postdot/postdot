import { describe, expect, it } from 'bun:test'

import { createPixelfedMediaMultipart } from './multipart'

function streamOf(text: string): ReadableStream<Uint8Array> {
    return new Blob([text]).stream()
}

describe('Pixelfed media multipart', () => {
    it('builds a bounded multipart body with the description and file parts', async () => {
        const multipart = createPixelfedMediaMultipart({
            contentType: 'image/jpeg',
            filename: 'lake.jpg',
            accessibilityText: 'A calm lake',
            size: 5,
            stream: streamOf('photo'),
        })

        expect(multipart.contentType).toStartWith('multipart/form-data; boundary=postdot-')
        const body = await new Response(multipart.stream).text()
        expect(body).toContain('name="description"\r\n\r\nA calm lake\r\n')
        expect(body).toContain('filename="lake.jpg"')
        expect(body).toContain('Content-Type: image/jpeg')
        expect(body).toContain('\r\n\r\nphoto\r\n')
        expect(body).toEndWith('--\r\n')
        expect(multipart.size).toBe(new TextEncoder().encode(body).length)
    })

    it('strips quotes and line breaks from interpolated multipart headers', async () => {
        const multipart = createPixelfedMediaMultipart({
            contentType: 'image/png',
            filename: 'bad"name\r\nInjected: 1.png',
            accessibilityText: 'Line one\r\nLine two',
            size: 3,
            stream: streamOf('png'),
        })
        const body = await new Response(multipart.stream).text()
        expect(body).toContain('filename="bad_name__Injected: 1.png"')
        expect(body).toContain('name="description"\r\n\r\nLine one Line two\r\n')
        expect(body.split('\r\n\r\n')).toHaveLength(3)
    })

    it('rejects an invalid content type and a changed stream size', async () => {
        expect(() =>
            createPixelfedMediaMultipart({
                contentType: 'image/jpeg\r\nX-Injected: 1',
                filename: 'lake.jpg',
                accessibilityText: '',
                size: 5,
                stream: streamOf('photo'),
            })
        ).toThrow(TypeError)

        const multipart = createPixelfedMediaMultipart({
            contentType: 'image/jpeg',
            filename: 'lake.jpg',
            accessibilityText: '',
            size: 4,
            stream: streamOf('photo'),
        })
        await expect(new Response(multipart.stream).text()).rejects.toThrow('size changed')
    })
})
