import type { ColorMatrix } from '../model/adjustments'

const VERTEX = `attribute vec2 p; varying vec2 at;
void main() { at = vec2(p.x, 1.0 - p.y); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`
const FRAGMENT = `precision highp float; varying vec2 at; uniform sampler2D image;
uniform vec4 r, g, b;
void main() {
    vec4 color = texture2D(image, at);
    vec4 source = vec4(color.rgb, 1.0);
    gl_FragColor = vec4(dot(source, r), dot(source, g), dot(source, b), color.a);
}`

interface Shader {
    gl: WebGLRenderingContext
    program: WebGLProgram
    source: CanvasImageSource | null
}

// One context for every image: browsers allow only a few per page.
let shader: Shader | null | undefined

function openShader(): Shader | null {
    const gl = document.createElement('canvas').getContext('webgl', {
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
    })
    const program = gl?.createProgram()
    if (!gl || !program) return null
    for (const [type, code] of [
        [gl.VERTEX_SHADER, VERTEX],
        [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
        const part = gl.createShader(type)
        if (!part) return null
        gl.shaderSource(part, code)
        gl.compileShader(part)
        gl.attachShader(program, part)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW)
    const position = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const [name, value] of [
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    ] as const)
        gl.texParameteri(gl.TEXTURE_2D, name, value)
    return { gl, program, source: null }
}

function runShader(source: HTMLCanvasElement, matrix: ColorMatrix): HTMLCanvasElement | null {
    if (shader === undefined || shader?.gl.isContextLost()) shader = openShader()
    if (!shader) return null
    const { gl, program } = shader
    const { width, height } = source
    if (Math.max(width, height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return null
    const surface = gl.canvas as HTMLCanvasElement
    if (surface.width !== width) surface.width = width
    if (surface.height !== height) surface.height = height
    gl.viewport(0, 0, width, height)
    // Uploading is the slow part: a dragged slider reuses the picture already there.
    if (shader.source !== source) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
        shader.source = source
    }
    ;['r', 'g', 'b'].forEach((name, row) => {
        gl.uniform4fv(gl.getUniformLocation(program, name), matrix.slice(row * 4, row * 4 + 4))
    })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    return gl.getError() === gl.NO_ERROR ? surface : null
}

/** The same arithmetic without a GPU, for browsers that refuse WebGL. */
export function applyMatrix(data: Uint8ClampedArray, matrix: ColorMatrix) {
    for (let index = 0; index < data.length; index += 4) {
        const r = data[index]!
        const g = data[index + 1]!
        const b = data[index + 2]!
        for (let row = 0; row < 3; row += 1) {
            const at = row * 4
            data[index + row] =
                r * matrix[at]! + g * matrix[at + 1]! + b * matrix[at + 2]! + 255 * matrix[at + 3]!
        }
    }
}

export function newCanvas(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width))
    canvas.height = Math.max(1, Math.round(height))
    return canvas
}

/** `source` with the matrix applied, drawn into `target`. */
export function adjustPixels(
    source: HTMLCanvasElement,
    matrix: ColorMatrix,
    target: HTMLCanvasElement
) {
    const ctx = target.getContext('2d')!
    ctx.clearRect(0, 0, target.width, target.height)
    const shaded = runShader(source, matrix)
    if (shaded) {
        ctx.drawImage(shaded, 0, 0)
        return
    }
    ctx.drawImage(source, 0, 0)
    const pixels = ctx.getImageData(0, 0, target.width, target.height)
    applyMatrix(pixels.data, matrix)
    ctx.putImageData(pixels, 0, 0)
}
