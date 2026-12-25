/**
 * The logo in volume, drawn by one fragment shader: two pieces that fit together, a flat back, the
 * tail set back at the front. It looks at the pointer, blinks and breathes.
 *
 * The outlines are the ones of the flat logo, in its own units (128 across).
 */
const fragment = `precision highp float;
uniform vec2 C;      // where the logo stands, in pixels
uniform float U;     // pixels per unit
uniform float S;     // 1 when the logo stands right of the words, -1 left of them
uniform vec2 P;      // where it looks
uniform float T, B;  // time, and how open the eyes are

float box(vec2 p, vec2 a, vec2 b) {
    vec2 c = (a + b) * .5, h = (b - a) * .5, d = abs(p - c) - h;
    return length(max(d, 0.)) + min(max(d.x, d.y), 0.);
}
float seg(vec2 p, vec2 a, vec2 b) {
    vec2 q = p - a, e = b - a;
    return length(q - e * clamp(dot(q, e) / dot(e, e), 0., 1.));
}
float smax(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.) / k;
    return max(a, b) + h * h * k * .25;
}
float head(vec2 p) {
    float d = seg(p, vec2(48.5, 48.5), vec2(79.5, 48.5)) - 30.5;
    d = min(d, box(p, vec2(18., 48.5), vec2(50., 79.)));
    float c = smax(box(p, vec2(20.6, 70.), vec2(37., 87.4)) - 2.6, 14. - length(p - vec2(37., 93.)), 2.5);
    return min(d, c);
}
float tail(vec2 p) {
    vec2 A = vec2(26.9, 102.), B = vec2(66., 60.5), C = vec2(26.9, 60.5);
    vec2 e0 = B - A, e1 = C - B, e2 = A - C, v0 = p - A, v1 = p - B, v2 = p - C;
    vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0., 1.);
    vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0., 1.);
    vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0., 1.);
    float g = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(
        min(vec2(dot(q0, q0), g * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), g * (v1.x * e1.y - v1.y * e1.x))),
        vec2(dot(q2, q2), g * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y) - 7.27;
}
float ext(float d, float z, float h, float r) {
    vec2 w = vec2(d + r, abs(z) - h + r);
    return min(max(w.x, w.y), 0.) + length(max(w, 0.)) - r;
}
mat2 rot(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, -s, s, c);
}
vec3 loc(vec3 p) {
    p.y -= .02 * sin(T * 1.1);
    p.xz = rot(-P.x * .5 - S * .34 + .05 * sin(T * .7)) * p.xz;
    p.yz = rot(P.y * .28 + .02 * sin(T * .9)) * p.yz;
    return p;
}
// Distance, and what is there: 0 the room, 1 the head, 2 the tail, 3 the eyes.
vec2 map(vec3 p) {
    vec3 q = loc(p);
    vec2 u = vec2(q.x * 50. + 64., 64. - q.y * 50.);
    float z = q.z * 50.;
    float h = ext(head(u), z, 13., 4.5);
    float t = ext(tail(u), z + 4.2, 8.5, 3.);
    vec2 e = u - vec2(P.x * 4., -P.y * 4.);
    float l = 5. * B;
    float ey = min(
        seg(e, vec2(54., 48.5 - l), vec2(54., 48.5 + l)),
        seg(e, vec2(78., 48.5 - l), vec2(78., 48.5 + l))) - 5.2 * mix(.45, 1., B);
    h = -min(-h, ext(ey, z - 16., 9., 1.5));
    float ink = ext(ey + .4, z - 3., 5., 1.);
    vec2 r = vec2(h, 1.);
    if (t < r.x) r = vec2(t, 2.);
    if (ink < r.x) r = vec2(ink, 3.);
    r.x /= 50.;
    float fl = p.y + 1.12, wl = p.z + 3.2, k = 1.6;
    float hh = clamp(.5 + .5 * (wl - fl) / k, 0., 1.);
    float bg = mix(wl, fl, hh) - k * hh * (1. - hh);
    if (bg < r.x) r = vec2(bg, 0.);
    return r;
}
vec3 nor(vec3 p) {
    vec2 e = vec2(.0015, 0.);
    return normalize(vec3(
        map(p + e.xyy).x - map(p - e.xyy).x,
        map(p + e.yxy).x - map(p - e.yxy).x,
        map(p + e.yyx).x - map(p - e.yyx).x));
}
float sh(vec3 o, vec3 d) {
    float r = 1., t = .04;
    for (int i = 0; i < 34; i++) {
        float h = map(o + d * t).x;
        r = min(r, 7. * h / t);
        t += clamp(h, .03, .22);
        if (r < .004 || t > 5.) break;
    }
    r = clamp(r, 0., 1.);
    return r * r * (3. - 2. * r);
}
float ao(vec3 p, vec3 n) {
    float s = 0., w = 1.;
    for (int i = 1; i < 5; i++) {
        float d = float(i) * .09;
        s += w * (d - map(p + n * d).x);
        w *= .6;
    }
    return clamp(1. - 1.5 * s, 0., 1.);
}
vec3 env(vec3 d) {
    d.x *= S;
    float a = smoothstep(.55, .95, dot(d, normalize(vec3(-.55, .75, .5))));
    float b = smoothstep(.86, .97, dot(d, normalize(vec3(.9, .25, .35))));
    return vec3(.10, .19, .52) * (.55 + .5 * d.y) + a * vec3(1.05) + b * vec3(.45, .6, 1.);
}
void main() {
    vec2 uv = (gl_FragCoord.xy - C) / U;
    vec3 ro = vec3(0., .28, 5.6), rd = normalize(vec3(uv, -1.72));
    rd.yz = rot(.045) * rd.yz;
    float t = 0.;
    vec2 h;
    for (int i = 0; i < 120; i++) {
        h = map(ro + rd * t);
        if (h.x < .0012 || t > 16.) break;
        t += h.x * .7;
    }
    vec3 p = ro + rd * t, n = nor(p), L = normalize(vec3(-.55 * S, .95, 1.25));
    float s = sh(p + n * .01, L), a = ao(p, n), df = max(dot(n, L), 0.);
    float fr = pow(1. - max(dot(n, -rd), 0.), 4.);
    vec3 c;
    if (h.y < .5) {
        vec2 o = p.xz - vec2(-.1 * S, .2);
        float sp = exp(-1.1 * dot(o, o) * .28);
        c = vec3(.020, .100, .70) * (.26 + .95 * df * s) * (.55 + .95 * sp) * mix(.4, 1., a);
        c += vec3(.05, .16, .55) * sp * s * .35;
    } else {
        vec3 m = h.y < 2.5
            ? mix(vec3(.95, .96, 1.), vec3(.20, .38, 1.), clamp(h.y - 1., 0., 1.))
            : vec3(.012, .022, .075);
        c = m * (vec3(.36, .41, .56) * (.72 + .28 * n.y) + 1.12 * df * s * vec3(1., .985, .96)
            + vec3(.05, .11, .36) * max(-n.y, 0.)) * mix(.35, 1., a);
        c += env(reflect(rd, n)) * (h.y > 2.5 ? .30 : .05 + .5 * fr) * mix(.4, 1., a);
    }
    c = c / (1. + .18 * c);
    c = pow(c, vec3(1. / 2.2));
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9, 78.2))) * 43758.5) - .5) / 200.;
    gl_FragColor = vec4(c, 1.);
}`

export interface LogoPose {
    /** Seconds; the logo breathes with them. */
    readonly time: number
    /** Where it looks, each from -1 to 1. */
    readonly look: readonly [number, number]
    /** 1 open, 0 closed. */
    readonly eyes: number
    readonly rightToLeft: boolean
}

/** Below this width the words stand under the logo. The style sheet says the same. */
export const STACKED_BELOW = 640

/** Where the logo stands in a panel of this size, from its left and bottom, and its scale. */
function frame(width: number, height: number, stacked: boolean, side: number) {
    if (!stacked) {
        const unit = Math.min(height, width / 2)
        return { x: width / 2 + side * 0.44 * unit, y: height / 2, unit: unit / 0.93 }
    }
    const unit = Math.min(width * 1.04, height * 0.64)
    return { x: width / 2 - side * 0.03 * unit, y: height - unit * 0.47, unit: unit / 0.93 }
}

/** Prepares a canvas, or answers `null` where the browser cannot draw the scene quickly. */
export function createLogoScene(canvas: HTMLCanvasElement, evenIfSlow = false) {
    const gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        failIfMajorPerformanceCaveat: !evenIfSlow,
    })
    const program = gl?.createProgram()
    if (!gl || !program) return null
    for (const [type, source] of [
        [gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'],
        [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
        const shader = gl.createShader(type)
        if (!shader) return null
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'a')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const at = (name: string) => gl.getUniformLocation(program, name)
    const uniforms = { C: at('C'), U: at('U'), S: at('S'), P: at('P'), T: at('T'), B: at('B') }

    return {
        draw(width: number, height: number, density: number, pose: LogoPose) {
            const across = Math.round(width * density)
            const down = Math.round(height * density)
            if (canvas.width !== across || canvas.height !== down) {
                canvas.width = across
                canvas.height = down
            }
            const side = pose.rightToLeft ? -1 : 1
            const place = frame(across, down, width < STACKED_BELOW, side)
            gl.viewport(0, 0, across, down)
            gl.uniform2f(uniforms.C, place.x, place.y)
            gl.uniform1f(uniforms.U, place.unit)
            gl.uniform1f(uniforms.S, side)
            gl.uniform2f(uniforms.P, ...pose.look)
            gl.uniform1f(uniforms.T, pose.time)
            gl.uniform1f(uniforms.B, Math.max(0.02, pose.eyes))
            gl.drawArrays(gl.TRIANGLES, 0, 3)
        },
        release: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
    }
}

const within = (value: number) => Math.max(-1, Math.min(1, value))

/**
 * Brings the logo of a panel to life, only while it is on screen. A device that cannot keep up gets
 * fewer pixels, then `onStop`: the still picture under the canvas is the same scene.
 */
export function runLogoScene({
    panel,
    canvas,
    onStart,
    onStop,
}: {
    readonly panel: HTMLElement
    readonly canvas: HTMLCanvasElement
    readonly onStart: () => void
    readonly onStop: () => void
}): () => void {
    let scene: ReturnType<typeof createLogoScene> = null
    let request = 0
    let visible = false
    let ended = false
    let drawn = 0
    let first = 0
    let blinkAt = 2.4
    let slow = 0
    let frames = 0
    let stalls = 0
    let settling = 2
    let target: [number, number] = [0, 0]
    let look: [number, number] = [0, 0]
    const densities = [Math.min(2, Math.max(1.7, window.devicePixelRatio || 1)), 1.2, 0.85]
    let quality = 0

    const end = () => {
        if (ended) return
        ended = true
        cancelAnimationFrame(request)
        observer.disconnect()
        window.removeEventListener('pointermove', follow)
        document.documentElement.removeEventListener('pointerleave', forget)
        document.removeEventListener('visibilitychange', settle)
        canvas.removeEventListener('webglcontextlost', stop)
        scene?.release()
    }
    const stop = () => {
        end()
        onStop()
    }
    const follow = (event: PointerEvent) => {
        if (!visible) return
        const box = panel.getBoundingClientRect()
        const stacked = box.width < STACKED_BELOW
        const left = getComputedStyle(panel).direction === 'rtl'
        const middle = stacked ? 0.5 : left ? 0.28 : 0.72
        target = [
            within((event.clientX - box.x - box.width * middle) / (box.width * 0.45)),
            within(
                -(event.clientY - box.y - box.height * (stacked ? 0.3 : 0.45)) / (box.height * 0.6)
            ),
        ]
    }
    const forget = () => {
        target = [0, 0]
    }
    /** Judges twenty frames at a time: when most come late, the picture gets coarser, then stops. */
    const keepsUp = (elapsed: number) => {
        if (elapsed > 250) return ++stalls < 3
        frames += 1
        if (elapsed > 55) slow += 1
        if (frames < 20) return true
        if (slow > 10) quality += 1
        frames = 0
        slow = 0
        stalls = 0
        return quality < densities.length
    }
    const tick = (now: number) => {
        if (!visible || ended || !scene) return
        request = requestAnimationFrame(tick)
        const elapsed = now - drawn
        if (elapsed < 30) return
        // The first frames after a pause say nothing of the device: the wait, then the warm-up.
        if (settling > 0) settling -= 1
        else if (!keepsUp(elapsed)) return stop()
        const starting = first === 0
        if (starting) first = now
        drawn = now
        const time = (now - first) / 1_000
        look = [look[0] + (target[0] - look[0]) * 0.12, look[1] + (target[1] - look[1]) * 0.12]
        if (time > blinkAt + 0.26) blinkAt = time + 2 + Math.random() * 3.5
        const eyes = time > blinkAt ? Math.abs(Math.cos(((time - blinkAt) / 0.26) * Math.PI)) : 1
        scene.draw(panel.clientWidth, panel.clientHeight, densities[quality] ?? 1, {
            time,
            look,
            eyes,
            rightToLeft: getComputedStyle(panel).direction === 'rtl',
        })
        if (starting) onStart()
    }
    const settle = () => {
        settling = 2
    }
    const observer = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? false
        cancelAnimationFrame(request)
        if (!visible) return
        settle()
        scene ??= createLogoScene(canvas)
        if (scene) request = requestAnimationFrame(tick)
        else stop()
    })
    observer.observe(panel)
    window.addEventListener('pointermove', follow, { passive: true })
    document.documentElement.addEventListener('pointerleave', forget)
    document.addEventListener('visibilitychange', settle)
    canvas.addEventListener('webglcontextlost', stop)
    return end
}
