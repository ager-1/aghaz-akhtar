/* ------------------------------------------------------------------
   Particle layer: one point cloud that re-forms into a different 3D
   object for whatever part of the page is in view.  Plain WebGL.

   Markup API
     data-shape="planet"     which shape to form (see SHAPES below)
     data-at="self"          centred in the element (default)
             "above"         floats in the element's top padding
             "corner"        small, peeking out from behind the card's top-left corner
             "row"           for data-shape="a+b+c": the swarm splits, one shape over each column
             "view"          centred in the viewport
     data-spin               element can be dragged to spin the shape
   ------------------------------------------------------------------ */
(() => {
    'use strict';

    const canvas = document.createElement('canvas');
    canvas.className = 'particle-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return; // the CSS orbs stay as the fallback background

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const small = matchMedia('(max-width: 768px)').matches;
    const N = small ? 8000 : 16000;
    const DUST = small ? 350 : 900;
    const MAX_QUIET = 12;
    const MORPH_SECONDS = 1.7;
    const CAMERA = 3.6;

    /* ---------------------------- Shapes ---------------------------- */
    const { PI, sin, cos, sqrt, abs, max, min, hypot, exp, round } = Math;
    const TAU = PI * 2;
    const U = (a = 0, b = 1) => a + Math.random() * (b - a);
    const pick = list => list[(Math.random() * list.length) | 0];
    const clamp = (v, a, b) => max(a, min(b, v));

    // Primitives return a function that yields one random point.
    const line = (a, b, j = 0.006) => () => {
        const t = U();
        return [a[0] + (b[0] - a[0]) * t + U(-j, j), a[1] + (b[1] - a[1]) * t + U(-j, j), a[2] + (b[2] - a[2]) * t + U(-j, j)];
    };
    const sphere = (c, r, bands = 0) => () => {
        let y = U(-1, 1);
        if (bands && U() < 0.75) y = clamp(round(y * bands) / bands, -0.98, 0.98);
        const a = U(0, TAU), q = sqrt(1 - y * y);
        return [c[0] + cos(a) * q * r, c[1] + y * r, c[2] + sin(a) * q * r];
    };
    // Flat ring lying in the xz plane, tilted about z.
    const ring = (c, r0, r1, tilt = 0, thick = 0.006) => () => {
        const a = U(0, TAU), r = U(r0, r1), x = cos(a) * r, y = U(-thick, thick);
        return [c[0] + x * cos(tilt) - y * sin(tilt), c[1] + x * sin(tilt) + y * cos(tilt), c[2] + sin(a) * r];
    };
    const torus = (c, r, tube, upright) => () => {
        const a = U(0, TAU), b = U(0, TAU), q = r + cos(b) * tube, h = sin(b) * tube;
        return upright ? [c[0] + cos(a) * q, c[1] + sin(a) * q, c[2] + h] : [c[0] + cos(a) * q, c[1] + h, c[2] + sin(a) * q];
    };
    const box = (c, h, faces = 0.25) => () => {
        const p = [U(-1, 1), U(-1, 1), U(-1, 1)];
        const i = (Math.random() * 3) | 0;
        p[i] = pick([-1, 1]);
        if (U() > faces) p[(i + 1) % 3] = pick([-1, 1]);
        return p.map((v, k) => c[k] + v * h[k] + U(-0.004, 0.004));
    };
    const grid = (y, h, step) => () => {
        const a = round(U(-h, h) / step) * step, b = U(-h, h);
        return U() < 0.5 ? [a, y, b] : [b, y, a];
    };
    // Extrude a 2D signed-distance shape, favouring its outline.
    const extrude = (sd, w, h, depth) => () => {
        for (let i = 0; i < 600; i++) {
            const x = U(-w, w), y = U(-h, h), s = sd(x, y);
            if (s > 0) continue;
            if (s > -0.022) return [x, y, U(-depth, depth)];
            if (U() < 0.09) return [x, y, pick([-depth, depth])];
        }
        return [0, 0, 0];
    };
    const sdBox = (x, y, w, h, r) => {
        const a = abs(x) - w + r, b = abs(y) - h + r;
        return hypot(max(a, 0), max(b, 0)) + min(max(a, b), 0) - r;
    };
    const sdSeg = (x, y, ax, ay, bx, by, r) => {
        const dx = bx - ax, dy = by - ay;
        const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1);
        return hypot(x - ax - dx * t, y - ay - dy * t) - r;
    };

    const visor = (depthFn) => () => {
        const t = U(0, TAU), n = 0.5;
        const c = cos(t), s = sin(t);
        let k = 1;
        const cap = U() < 0.28;
        if (cap) k = sqrt(U());
        const x = Math.sign(c) * Math.pow(abs(c), n) * 0.82 * k;
        let y = Math.sign(s) * Math.pow(abs(s), n) * 0.44 * k;
        if (y < 0) y += 0.2 * exp(-Math.pow(x / 0.17, 2)) * (abs(y) / 0.44); // nose bridge
        return [x, y, cap ? 0.72 - 0.12 * x * x : depthFn() - 0.12 * x * x];
    };

    const SHAPES = {
        // Faint dust that thins out from the edge of the portrait on the home page
        halo: {
            yaw: 0, pitch: 0, parts: [
                [1, () => { const a = U(0, TAU), r = 1.01 - 0.11 * Math.log(1 - U(0, 0.98)); return [cos(a) * r, sin(a) * r, 0]; }]]
        },
        headset: {
            yaw: -0.62, pitch: 0.2, sway: 0.4, parts: [
                [5, visor(() => pick([0.16, 0.72, U(0.16, 0.72)]))],
                [2.2, () => { const a = U(0, PI); return [0.8 * cos(a), pick([-0.1, 0.1, U(-0.1, 0.1)]) + 0.04, 0.16 - 1.1 * sin(a)]; }],
                [1, () => { const a = U(0, PI / 2); return [pick([-0.07, 0.07, U(-0.07, 0.07)]), 0.08 + 0.52 * cos(a) * (0.7 + 0.5 * sin(2 * a)), 0.3 - 1.24 * sin(a)]; }],
                [0.9, () => { const a = U(0, TAU), c = pick([[-0.55, 0.2], [0.55, 0.2], [-0.55, -0.2], [0.55, -0.2]]); return [c[0] + 0.075 * cos(a), c[1] + 0.075 * sin(a), 0.71]; }]]
        },
        room: {
            yaw: 0.7, pitch: 0.42, sway: 0.3, parts: [
                [3, grid(-0.6, 0.95, 0.19)],
                [2.4, () => pick([line([-0.95, -0.6, -0.95], [-0.95, 0.65, -0.95]), line([0.95, -0.6, -0.95], [0.95, 0.65, -0.95]), line([-0.95, 0.65, -0.95], [0.95, 0.65, -0.95]), line([-0.95, -0.6, 0.95], [-0.95, 0.65, 0.95]), line([-0.95, 0.65, -0.95], [-0.95, 0.65, 0.95])])()],
                [1.6, () => pick([box([0.1, 0.1, -0.95], [0.45, 0.3, 0.01]), line([0.1, -0.2, -0.95], [0.1, 0.4, -0.95])])()],
                [1.6, box([-0.55, -0.42, 0.1], [0.24, 0.12, 0.55])],
                [1.2, box([-0.76, -0.2, 0.1], [0.05, 0.2, 0.55])],
                [1, box([0.2, -0.45, 0.15], [0.26, 0.03, 0.3])],
                [0.7, () => pick([line([0.2, 0.65, 0.15], [0.2, 0.32, 0.15]), ring([0.2, 0.22, 0.15], 0.16, 0.18), ring([0.2, 0.32, 0.15], 0.05, 0.06)])()]]
        },
        pin: {
            yaw: 0.3, pitch: 0.3, sway: 0.55, parts: [
                [6, (() => {
                    const f = extrude((x, y) => {
                        const head = hypot(x, y - 0.42) - 0.4;
                        const t = clamp((0.3 - y) / 0.78, 0, 1);
                        const tail = y < 0.3 && y > -0.48 ? abs(x) - 0.385 * (1 - t) : 1;
                        return max(min(head, tail), 0.16 - hypot(x, y - 0.42));
                    }, 0.45, 0.9, 0.1);
                    return f;
                })()],
                [0.9, ring([0, -0.62, 0], 0.2, 0.22)], [1.2, ring([0, -0.62, 0], 0.5, 0.52)], [1.5, ring([0, -0.62, 0], 0.84, 0.86)],
                [1.2, () => { const t = round(U() * 14) / 14, a = U(0, TAU), r = 0.028 * sqrt(U()); return [-1.15 * t + r * cos(a), -0.62, 0.4 * sin(t * 4.2) + r * sin(a)]; }]]
        },
        planet: {
            yaw: 0.4, pitch: 0.34, spin: 0.22, parts: [
                [5, sphere([0, 0, 0], 0.56, 11)],
                [4, ring([0, 0, 0], 0.76, 0.98, 0.32)], [1.6, ring([0, 0, 0], 1.06, 1.16, 0.32)],
                [0.6, sphere([-1.1, 0.5, 0.3], 0.1)]]
        },
        tides: {
            yaw: 0.5, pitch: 0.4, sway: 0.3, parts: [
                [7, () => { const x = U(-1.15, 1.15), z = round(U(-1.1, 1.1) * 13) / 13; return [x, -0.4 + 0.13 * sin(x * 4 + z * 2.4) + 0.07 * sin(z * 6 - x * 2), z]; }],
                [2.2, sphere([0.1, 0.45, -0.2], 0.3, 9)]]
        },
        mask: {
            yaw: -0.4, pitch: 0.05, sway: 0.55, parts: [
                [9, () => {
                    for (; ;) {
                        let y = U(-0.97, 0.97);
                        if (U() < 0.8) y = round(y * 24) / 24;
                        const a = U(0.02, PI - 0.02), q = sqrt(max(0, 1 - y * y));
                        const x = cos(a) * q * (y < 0 ? 0.62 + 0.16 * y : 0.62), yy = y * 0.9;
                        const e = hypot((abs(x) - 0.25) / 0.15, (yy - 0.12) / 0.075);
                        if (e < 1) continue;
                        return [x, yy, sin(a) * q * 0.52 + 0.13 * exp(-Math.pow(x / 0.08, 2) - Math.pow((yy + 0.08) / 0.17, 2)) - 0.2];
                    }
                }],
                [1.4, () => { const a = U(0, TAU), s = pick([-1, 1]); return [s * 0.25 + 0.15 * cos(a), 0.12 + 0.075 * sin(a), 0.27]; }]]
        },
        flood: {
            yaw: 0.6, pitch: 0.4, sway: 0.3, parts: [
                [5, () => { const x = U(-1.1, 1.1), z = round(U(-1.05, 1.05) * 12) / 12; return [x, -0.32 + 0.05 * sin(x * 7 + z * 5), z]; }],
                ...[[-0.6, -0.5, 0.22, 0.5], [0.05, -0.6, 0.2, 0.75], [0.65, -0.35, 0.24, 0.4], [-0.35, 0.3, 0.2, 0.32], [0.45, 0.45, 0.18, 0.52]].flatMap(([x, z, w, h]) => [
                    [1.1, box([x, -0.32 + h / 2, z], [w, h / 2, w], 0.1)],
                    [0.5, () => line([x + pick([-w, w]), -0.32 + h, z + pick([-w, w])], [x, -0.1 + h, z])()]])]
        },
        // Blender's default scene: cube, camera, floor grid
        render: {
            yaw: 0.5, pitch: 0.36, sway: 0.35, parts: [
                [2.2, grid(-0.5, 1, 0.25)],
                [3.4, box([-0.25, -0.12, 0], [0.36, 0.36, 0.36], 0.3)],
                [2.4, () => {
                    const apex = [1.02, 0.72, 0.62], c = [[0.52, 0.68, 0.72], [0.52, 0.22, 0.72], [0.72, 0.22, 0.12], [0.72, 0.68, 0.12]];
                    const i = (U() * 4) | 0;
                    return (U() < 0.5 ? line(apex, c[i]) : line(c[i], c[(i + 1) % 4]))();
                }],
                [0.5, sphere([-0.8, 0.72, -0.4], 0.08)]]
        },
        gamepad: {
            yaw: -0.3, pitch: -0.3, sway: 0.45, parts: [[1, extrude((x, y) => {
                const ax = abs(x);
                let s = min(sdBox(x, y - 0.12, 0.72, 0.32, 0.26), sdSeg(ax, y, 0.62, 0.05, 0.8, -0.46, 0.21));
                s = max(s, 0.12 - hypot(ax - 0.27, y + 0.03));
                s = max(s, -min(sdBox(x + 0.55, y - 0.2, 0.13, 0.042, 0.01), sdBox(x + 0.55, y - 0.2, 0.042, 0.13, 0.01)));
                const bx = abs(x - 0.55), by = abs(y - 0.2);
                return max(s, 0.044 - min(hypot(bx - 0.105, by), hypot(bx, by - 0.105)));
            }, 1.05, 0.72, 0.13)]]
        },
        code: {
            yaw: 0.35, pitch: 0.12, sway: 0.45, parts: [[1, extrude((x, y) => min(
                sdSeg(abs(x), abs(y), 0.98, 0, 0.5, 0.46, 0.085),
                sdSeg(x, y, 0.17, 0.56, -0.17, -0.56, 0.085)), 1.1, 0.7, 0.12)]]
        },
        cube: {
            yaw: 0.6, pitch: 0.5, spin: 0.3, parts: [
                [4, box([0, 0, 0], [0.62, 0.62, 0.62], 0.12)], [2, box([0, 0, 0], [0.3, 0.3, 0.3], 0.5)],
                [1, () => { const c = [pick([-1, 1]), pick([-1, 1]), pick([-1, 1])]; return line(c.map(v => v * 0.3), c.map(v => v * 0.62))(); }]]
        },
        network: (() => {
            const nodes = Array.from({ length: 16 }, (_, i) => {
                const y = 1 - (i + 0.5) / 8, a = i * 2.399, q = sqrt(1 - y * y);
                return [cos(a) * q * 0.9, y * 0.82, sin(a) * q * 0.9];
            });
            const links = nodes.flatMap(a => nodes.filter(b => b !== a)
                .sort((p, q) => hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]) - hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]))
                .slice(0, 3).map(b => line(a, b)));
            return { yaw: 0, pitch: 0.2, spin: 0.2, parts: [[4, () => pick(links)()], [3, () => sphere(pick(nodes), 0.075)()]] };
        })(),
        links: {
            yaw: 0.35, pitch: 0.42, sway: 0.5, parts: [
                [1, torus([-0.48, 0, 0], 0.62, 0.1, true)], [1, torus([0.48, 0, 0], 0.62, 0.1, false)]]
        },
        trophy: {
            yaw: 0.2, pitch: 0.16, sway: 0.6, parts: [
                [5, () => {
                    let t = U(); if (U() < 0.75) t = round(t * 13) / 13;
                    const a = U(0, TAU), r = 0.1 + 0.44 * Math.pow(t, 0.42);
                    return [cos(a) * r, -0.22 + 0.98 * t, sin(a) * r];
                }],
                [1.6, ring([0, 0.76, 0], 0.52, 0.56)],
                [1, () => { const a = U(0, TAU), y = U(-0.62, -0.22); const r = 0.06 + 0.16 * Math.pow(abs(y + 0.4) / 0.22, 2) * 0.4; return [cos(a) * r, y, sin(a) * r]; }],
                [1.6, box([0, -0.76, 0], [0.32, 0.13, 0.32], 0.2)],
                [1.8, () => { const s = pick([-1, 1]), a = U(-PI * 0.62, PI * 0.62), b = U(0, TAU), q = 0.26 + 0.035 * cos(b); return [s * (0.5 + q * cos(a)), 0.38 + q * sin(a), 0.035 * sin(b)]; }]]
        },
        corridor: {
            yaw: 0.32, pitch: 0.16, sway: 0.25, parts: [
                [4, () => { const z = round(U(-4, 4)) * 0.3, a = [-0.55, -0.55, z], b = [0.55, -0.55, z], c = [0.55, 0.6, z], d = [-0.55, 0.6, z]; return pick([line(a, b), line(b, c), line(c, d), line(d, a)])(); }],
                [2, () => { const x = pick([-0.55, 0.55]), y = pick([-0.55, 0.6]); return line([x, y, -1.2], [x, y, 1.2])(); }],
                [2, () => [round(U(-3, 3)) * 0.18, -0.55, U(-1.2, 1.2)]],
                [1.6, () => box([pick([-0.55, 0.55]), -0.15, pick([-0.75, 0.15, 0.75])], [0.005, 0.4, 0.14])()]]
        },
        phone: {
            yaw: -0.5, pitch: 0.12, sway: 0.5, parts: [
                [5, extrude((x, y) => max(sdBox(x, y, 0.46, 0.92, 0.13), -sdBox(x, y, 0.4, 0.86, 0.09)), 0.5, 0.95, 0.05)],
                [1, line([-0.1, 0.78, 0.05], [0.1, 0.78, 0.05], 0.018)],
                [2.6, box([0, 0.05, 0.4], [0.2, 0.2, 0.2], 0.2)],
                [1.4, ring([0, -0.3, 0.4], 0.3, 0.33)]]
        },
        pointer: {
            yaw: 0.75, pitch: 0.22, sway: 0.25, parts: [
                [2, box([-0.02, -0.42, 1], [0.1, 0.12, 0.26], 0.4)], [1.4, torus([-0.02, -0.26, 0.82], 0.2, 0.025, true)],
                [1.6, line([-0.02, -0.38, 0.75], [0, 0.1, -0.9], 0.01)],
                ...[0.12, 0.34, 0.56, 0.78].map(r => [0.6 + r * 1.6, () => { const a = U(0, TAU); return [r * cos(a), 0.1 + r * sin(a), -0.9]; }])]
        },
        sun: {
            yaw: 0.3, pitch: 0.3, sway: 0.35, parts: [
                [4, sphere([0, 0.32, 0], 0.32, 10)],
                [2, () => { const i = round(U(0, 12)), a = i / 12 * TAU; return line([0.44 * cos(a), 0.32 + 0.44 * sin(a), 0], [0.62 * cos(a), 0.32 + 0.62 * sin(a), 0])(); }],
                [1.6, () => { const a = round(U(0, 40)) / 40 * PI; return [1.05 * cos(a), -0.55 + 1.02 * sin(a) * 0.86, 0]; }],
                [2.4, grid(-0.55, 0.9, 0.18)]]
        },
        field: {
            yaw: 0, pitch: 0.3, sway: 0.12, parts: [[1, () => {
                const x = U(-2.6, 2.6), z = round(U(-1.6, 1.4) * 9) / 9;
                return [x, -0.55 + 0.16 * sin(x * 2.2 + z * 1.7) + 0.1 * sin(z * 4 - x), z];
            }]]
        }
    };

    const cache = {};
    // Which column's shape a particle belongs to when the swarm forms several at once
    const slotOf = (i, count) => Math.floor((rand[i * 4] * 7) % 1 * count);
    const columns = name => name.split('+').length;
    function points(name) {
        if (cache[name]) return cache[name];
        if (name.includes('+')) {
            const sets = name.split('+').map(points), mixed = new Float32Array(N * 3);
            for (let i = 0; i < N; i++) mixed.set(sets[slotOf(i, sets.length)].subarray(i * 3, i * 3 + 3), i * 3);
            return (cache[name] = mixed);
        }
        const { parts } = SHAPES[name];
        const total = parts.reduce((s, p) => s + p[0], 0);
        const out = new Float32Array(N * 3);
        // Interleaved by golden ratio so any prefix of the buffer is the whole shape.
        for (let i = 0; i < N; i++) {
            let w = ((i * 0.61803398875) % 1) * total, k = 0;
            while (k < parts.length - 1 && w > parts[k][0]) w -= parts[k++][0];
            out.set(parts[k][1](), i * 3);
        }
        return (cache[name] = out);
    }

    /* ---------------------------- Shaders --------------------------- */
    const COMMON = `
        precision highp float;
        uniform vec2 uRes; uniform float uT, uDpr; uniform vec3 uOcc; // uOcc: portrait circle
        uniform vec4 uMouse;           // x, y, strength
        uniform vec3 uWave[3];         // x, y, age in seconds
        uniform vec4 uQuiet[${MAX_QUIET}]; // text blocks: centre xy, half-size
        varying vec4 vColor;
        const vec3 LOW = vec3(.42), MID = vec3(.78), HIGH = vec3(1.);
        vec2 interact(vec2 s, float weight) {
            vec2 d = s - uMouse.xy;
            float l = length(d) + .001, f = exp(-l*l/11000.) * uMouse.z * weight;
            s += (d/l) * f * 58. + vec2(-d.y, d.x)/l * f * 26.;
            for (int i = 0; i < 3; i++) {
                float age = uWave[i].z;
                if (age > 1.6) continue;
                vec2 w = s - uWave[i].xy; float r = length(w) + .001, g = (r - age*760.)/70.;
                s += (w/r) * exp(-g*g) * 62. * weight * (1. - age/1.6);
            }
            return s;
        }
        float quiet(vec2 s) {
            float a = 1.;
            for (int i = 0; i < ${MAX_QUIET}; i++) {
                if (uQuiet[i].z <= 0.) continue;
                vec2 q = abs(s - uQuiet[i].xy) - uQuiet[i].zw;
                float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
                a = min(a, mix(.05, 1., smoothstep(-6., 46., d)));
            }
            return a;
        }
        void place(vec2 s) { gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0., 1.); }`;

    const CLOUD_VS = COMMON + `
        attribute vec3 aA, aB; attribute vec4 aR;
        uniform mat3 uRot; uniform vec3 uFrom, uTo; uniform vec2 uFade, uFloor;
        uniform float uP, uVel, uSpacing, uCount;
        void main() {
            float d = aR.x*.45, m = smoothstep(d, d+.55, uP);
            vec3 p = mix(aA, uRot*aB, m);
            p += (aR.yzw - .5) * sin(m*3.14159) * 1.1;
            p += .009 * sin(uT*vec3(.9,1.1,.7) + aR.yzw*40.);
            vec3 an = mix(uFrom, uTo, m);
            float w = ${CAMERA.toFixed(1)} / max(.8, ${CAMERA.toFixed(1)} - p.z);
            float slot = floor(fract(aR.x*7.) * uCount) - (uCount - 1.)*.5;
            vec2 s = an.xy + (vec2(p.x, -p.y) * w + vec2(slot*uSpacing*m, 0.)) * an.z;
            s.y += uVel * (aR.y - .5) * 1.6;
            vec2 rest = s;
            s = interact(s, .55 + aR.z*.9);
            place(s);
            float hot = exp(-dot(rest-uMouse.xy, rest-uMouse.xy)/9000.) * uMouse.z;
            float sweep = mod(uT*.42, 3.4) - 1.5;               // the scanner pass
            float scan = exp(-pow((p.y - sweep)*16., 2.));
            float depth = clamp(.62 + p.z*.42, .2, 1.);
            float h = clamp(p.y*.62 + .5, 0., 1.);
            vec3 c = h < .55 ? mix(LOW, MID, h/.55) : mix(MID, HIGH, (h-.55)/.45);
            c = mix(c, HIGH, clamp(hot + scan*.7, 0., 1.));
            float a = depth * mix(uFade.x, uFade.y, m) * max(quiet(s), mix(uFloor.x, uFloor.y, m)) * (.45 + aR.w*.55 + scan*.5 + hot*.4);
            if (uOcc.z > 0.) {                                   // never draw over the portrait
                float inside = 1. - smoothstep(uOcc.z-1.5, uOcc.z+1.5, distance(s, uOcc.xy));
                a *= 1. - inside;
            }
            vColor = vec4(c, clamp(a, 0., 1.));
            gl_PointSize = clamp((.95 + aR.w*1.15 + scan*.7 + hot*.8) * w * uDpr * mix(.85, 1.2, clamp(an.z/300., 0., 1.)), 1., 9.*uDpr);
        }`;

    const DUST_VS = COMMON + `
        attribute vec4 aR; uniform float uScroll; uniform vec2 uLook;
        void main() {
            float z = .15 + aR.z*aR.z*.85;
            vec2 q = vec2(aR.x + uT*.004*z, aR.y - uScroll*.00055*z + sin(uT*.2+aR.w*6.28)*.006);
            vec2 s = (fract(q)*1.1 - .05) * uRes - uLook*z*46.;
            s = interact(s, z);
            place(s);
            vColor = vec4(mix(LOW, MID, aR.w), (.12 + z*.42) * quiet(s) * (uOcc.z > 0. ? step(uOcc.z, distance(s, uOcc.xy)) : 1.));
            gl_PointSize = (.8 + z*1.9) * uDpr;
        }`;

    const FS = `
        precision mediump float; varying vec4 vColor; uniform float uLight;
        void main() {
            float d = length(gl_PointCoord - .5);
            float a = vColor.a * smoothstep(.5, .28, d);
            vec3 c = mix(vColor.rgb, 1. - vColor.rgb, uLight);      // dark ink on light pages
            gl_FragColor = vec4(c * a, a * mix(.6, 1., uLight));
        }`;

    function program(vs, fs) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            console.warn('Particle layer disabled:', gl.getProgramInfoLog(p) || 'shader failed to compile');
            return null;
        }
        const u = {}, a = {};
        for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) {
            const n = gl.getActiveUniform(p, i).name;
            u[n.replace('[0]', '')] = gl.getUniformLocation(p, n);
        }
        for (let i = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i--;) {
            const n = gl.getActiveAttrib(p, i).name;
            a[n] = gl.getAttribLocation(p, n);
        }
        return { p, u, a };
    }
    const cloud = program(CLOUD_VS, FS), dust = program(DUST_VS, FS);
    if (!cloud || !dust) return;

    const buffer = data => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        return b;
    };
    const fill = (b, data) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); };
    const bind = (loc, b, size) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    const rand = new Float32Array(N * 4).map(() => Math.random());
    const bufR = buffer(rand);

    /* ------------------------ Page anchoring ------------------------ */
    document.body.prepend(canvas);
    document.documentElement.classList.add('has-particles');

    let W = 0, H = 0, dpr = 1, quality = 1;
    function resize() {
        W = document.documentElement.clientWidth;
        H = window.innerHeight;
        dpr = min(window.devicePixelRatio || 1, 1.75) * quality;
        canvas.width = round(W * dpr);
        canvas.height = round(H * dpr);
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
        gl.viewport(0, 0, canvas.width, canvas.height);
        wake();
    }

    const visibleSet = (selector) => {
        const set = new Set();
        const io = new IntersectionObserver(es => {
            es.forEach(e => e.isIntersecting ? set.add(e.target) : set.delete(e.target));
            wake();
        }, { rootMargin: '30% 0px' });
        document.querySelectorAll(selector).forEach(el => io.observe(el));
        return set;
    };
    const anchors = visibleSet('[data-shape]');
    const quietEls = visibleSet('.hero-content, .section-header, .work-info, .filter-btn, .doc-header, .doc-back-btn, .doc-card, ' +
        '.contact-info, .contact-links, .card-inner, .cert-card, .certs-stats, .star-label, .tech-card-title, .tech-list, ' +
        '.skills-desc-list');

    // Where a shape lives on screen: x, y, pixels-per-unit, opacity
    function locate(el, at = el.dataset.at || 'self') {
        const r = el.getBoundingClientRect();
        if (!r.width) return null;
        const unit = small ? 80 : 92;
        switch (at) {
            case 'above': return [r.left + r.width / 2, r.top + parseFloat(getComputedStyle(el).paddingTop) - unit * 1.02, unit, 1];
            case 'corner': {
                const u = small ? 42 : 48, pad = parseFloat(getComputedStyle(el).paddingTop);
                return [max(r.left + u * 0.6, u * 1.35), r.top + pad - u * 0.62, u, 1];
            }
            case 'row': {
                // Centre of the whole row of shapes, each placed as its column asks.
                const [x, y, u, fade] = locate(el.firstElementChild);
                const span = el.lastElementChild.getBoundingClientRect().left - r.left;
                return [x + span / 2, y, u, fade, span / (el.children.length - 1) / u];
            }
            case 'view': return [W / 2, H * 0.52, min(H * 0.42, W * 0.6), 0.8];
            case 'portrait': {
                const p = el.querySelector('img').getBoundingClientRect();
                return [p.left + p.width / 2, p.top + p.height / 2, p.width / 2, 0.3];
            }
        }
        return [r.left + r.width / 2, r.top + r.height / 2, min(r.width, r.height) * 0.42, 1];
    }

    // How visible a shape stays behind text blocks: corner shapes stay solid, since the card hides the rest.
    const floorOf = ({ el, at }) =>
        el && (at === 'corner' || (at === 'row' && el.firstElementChild.dataset.at === 'corner')) ? 1 : 0;

    function choose() {
        let best = null, score = Infinity;
        anchors.forEach(el => {
            if (el.parentElement.dataset.at === 'row' && el.parentElement.offsetWidth) return; // the row draws them all
            const r = el.getBoundingClientRect();
            if (!r.width) return;
            const d = max(r.top - H * 0.5, H * 0.5 - r.bottom, 0);
            if (d < score) { score = d; best = el; }
        });
        return best;
    }

    /* ---------------------------- State ----------------------------- */
    const reach = new Float32Array(N * 3);      // where particles are leaving from, in view space
    let current = null, currentEl = null, progress = 1;
    let from = { el: null, at: null, last: [0, 0, 1, 1] };
    let to = { el: null, at: null, last: [0, 0, 1, 1] };
    let spin = 0, yaw = 0, pitch = 0, dragVX = 0, dragVY = 0, dragYaw = 0, dragPitch = 0, dragging = null;
    let rot = new Float32Array(9);
    let bufA, bufB;

    const place = a => {
        const p = a.el && a.el.isConnected && locate(a.el, a.at);
        return p ? (a.last = p) : a.last;
    };

    function rotation(name, t) {
        const s = SHAPES[name.split('+')[0]];
        yaw = s.yaw + dragYaw + look.x * 0.35 + (s.spin ? spin * s.spin : sin(t * 0.45) * (s.sway || 0));
        pitch = s.pitch + dragPitch + look.y * 0.18;
        const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
        // column-major Rx(pitch) * Ry(yaw)
        return new Float32Array([cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]);
    }
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

    // Freeze the on-screen cloud (even mid-morph) as the new starting point, relative to the anchor being left.
    function bake() {
        const B = points(current), count = columns(current), a = from.last, b = to.last;
        for (let i = 0; i < N; i++) {
            const j = i * 3, d = rand[i * 4] * 0.45, m = smooth(d, d + 0.55, progress), k = sin(m * PI) * 1.1;
            const x = B[j], y = B[j + 1], z = B[j + 2], v = [0, 0, 0];
            for (let c = 0; c < 3; c++) {
                const r = rot[c] * x + rot[c + 3] * y + rot[c + 6] * z;
                v[c] = reach[j + c] + (r - reach[j + c]) * m + (rand[i * 4 + 1 + c] - 0.5) * k;
            }
            const w = CAMERA / max(0.8, CAMERA - v[2]);
            const size = (a[2] + (b[2] - a[2]) * m) / b[2];
            reach[j] = (a[0] - b[0]) * (1 - m) / b[2] / w + v[0] * size + (slotOf(i, count) - (count - 1) / 2) * (b[4] || 0) * m * size / w;
            reach[j + 1] = -(a[1] - b[1]) * (1 - m) / b[2] / w + v[1] * size;
            reach[j + 2] = v[2];
        }
        fill(bufA, reach);
    }

    function setTarget(el) {
        const name = el.dataset.shape.split('+').every(n => SHAPES[n]) ? el.dataset.shape : 'field';
        if (current) {
            bake();
            from = { el: to.el, at: to.at, last: to.last };
        }
        to = { el, at: el.dataset.at, last: to.last };
        place(to);
        if (currentEl) currentEl.classList.remove('is-active');
        el.classList.add('is-active');
        currentEl = el;
        current = name;
        fill(bufB, points(name));
        progress = reduced ? 1 : 0;
        dragYaw %= TAU;
    }

    // Carry the cloud over from the page the visitor just left.
    function begin() {
        let prev = null;
        try { prev = JSON.parse(sessionStorage.getItem('cloud')); } catch (e) { /* private mode */ }
        if (prev && SHAPES[prev.shape]) {
            const src = points(prev.shape), r = prev.rot;
            for (let i = 0; i < N; i++) {
                const j = i * 3;
                for (let c = 0; c < 3; c++) reach[j + c] = r[c] * src[j] + r[c + 3] * src[j + 1] + r[c + 6] * src[j + 2];
            }
            from.last = [prev.at[0] * W, prev.at[1] * H, prev.at[2], prev.at[3]];
        } else {
            for (let i = 0; i < N * 3; i++) reach[i] = U(-2.2, 2.2);
            from.last = [W / 2, H / 2, max(W, H) * 0.4, 0];
        }
        bufA = buffer(reach);
        bufB = buffer(reach);
    }
    window.addEventListener('pagehide', () => {
        if (!current) return;
        const p = to.last;
        try {
            sessionStorage.setItem('cloud', JSON.stringify({ shape: current.split('+')[0], rot: Array.from(rot), at: [p[0] / W, p[1] / H, p[2], p[3]] }));
        } catch (e) { /* private mode */ }
    });

    /* ------------------------- Interaction -------------------------- */
    const mouse = { x: -999, y: -999, tx: -999, ty: -999, s: 0, on: 0 };
    const look = { x: 0, y: 0 };
    const waves = new Float32Array(9).fill(9);
    let nextWave = 0, lastScroll = window.scrollY, vel = 0;

    if (!reduced) {
        window.addEventListener('pointermove', e => {
            if (mouse.on === 0 && mouse.s < 0.02) { mouse.x = e.clientX; mouse.y = e.clientY; }
            mouse.tx = e.clientX; mouse.ty = e.clientY; mouse.on = 1;
            if (dragging) {
                dragVX = (e.clientX - dragging.x) * 0.008;
                dragVY = (e.clientY - dragging.y) * 0.005;
                dragYaw += dragVX;
                dragPitch = clamp(dragPitch + dragVY, -1, 1);
                dragging = { x: e.clientX, y: e.clientY };
            }
        }, { passive: true });
        document.documentElement.addEventListener('pointerleave', () => { mouse.on = 0; });
        window.addEventListener('pointerdown', e => {
            waves.set([e.clientX, e.clientY, 0], nextWave * 3);
            nextWave = (nextWave + 1) % 3;
            if (e.target.closest('[data-spin]')) {
                dragging = { x: e.clientX, y: e.clientY };
                document.documentElement.classList.add('is-spinning');
            }
        });
        const release = e => {
            dragging = null;
            document.documentElement.classList.remove('is-spinning');
            if (e.pointerType !== 'mouse') mouse.on = 0;
        };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
    }

    /* ----------------------------- Loop ----------------------------- */
    const quietData = new Float32Array(MAX_QUIET * 4);
    function readQuiet() {
        quietData.fill(0);
        const rects = [];
        quietEls.forEach(el => {
            const r = el.getBoundingClientRect();
            // Padding reserved for a floating shape isn't text, so leave it clear.
            const top = r.top + (el.dataset.at === 'above' ? parseFloat(getComputedStyle(el).paddingTop) : 0);
            if (r.width && r.bottom > -40 && top < H + 40) rects.push({ left: r.left, top, width: r.width, height: r.bottom - top });
        });
        if (rects.length > MAX_QUIET) rects.sort((a, b) => b.width * b.height - a.width * a.height);
        rects.slice(0, MAX_QUIET).forEach((r, i) =>
            quietData.set([r.left + r.width / 2, r.top + r.height / 2, r.width / 2, r.height / 2], i * 4));
    }

    function common({ p, u }, t) {
        gl.useProgram(p);
        if (to.at === 'portrait') gl.uniform3f(u.uOcc, to.last[0], to.last[1], to.last[2] + 1);
        else gl.uniform3f(u.uOcc, 0, 0, 0);
        gl.uniform2f(u.uRes, W, H);
        gl.uniform1f(u.uT, t);
        gl.uniform1f(u.uDpr, dpr);
        gl.uniform1f(u.uLight, light);
        gl.uniform4f(u.uMouse, mouse.x, mouse.y, mouse.s, 0);
        gl.uniform3fv(u.uWave, waves);
        gl.uniform4fv(u.uQuiet, quietData);
    }

    function draw(t) {
        readQuiet();
        rot = rotation(current, t);
        const a = place(from), b = place(to);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        common(dust, t);
        gl.uniform1f(dust.u.uScroll, window.scrollY);
        gl.uniform2f(dust.u.uLook, look.x, look.y);
        bind(dust.a.aR, bufR, 4);
        gl.drawArrays(gl.POINTS, 0, DUST);

        common(cloud, t);
        const u = cloud.u;
        gl.uniformMatrix3fv(u.uRot, false, rot);
        gl.uniform3f(u.uFrom, a[0], a[1], a[2]);
        gl.uniform3f(u.uTo, b[0], b[1], b[2]);
        gl.uniform2f(u.uFade, a[3], b[3]);
        gl.uniform2f(u.uFloor, floorOf(from), floorOf(to));
        gl.uniform1f(u.uP, progress);
        gl.uniform1f(u.uSpacing, b[4] || 0);
        gl.uniform1f(u.uCount, columns(current));
        gl.uniform1f(u.uVel, vel);
        bind(cloud.a.aA, bufA, 3);
        bind(cloud.a.aB, bufB, 3);
        bind(cloud.a.aR, bufR, 4);
        gl.drawArrays(gl.POINTS, 0, round(N * quality));
    }

    const isLight = () => document.documentElement.dataset.theme === 'light' ? 1 : 0;
    let light = isLight();
    let raf = 0, last = 0, time = 0, slow = 0, frames = 0;
    function frame(now) {
        raf = 0;
        const gap = (now - last) / 1000;
        const dt = min(gap, 0.05);
        last = now;
        const el = choose();
        if (el && el !== currentEl) setTarget(el);
        if (!current) return;

        if (reduced) light = isLight();
        else {
            time += dt;
            spin += dt * (dragging ? 0 : 1) + (window.scrollY - lastScroll) * 0.0016;
            progress = min(1, progress + min(gap, 0.6) / MORPH_SECONDS);
            const ease = 1 - exp(-dt * 12);
            light += (isLight() - light) * ease * 0.6;
            mouse.x += (mouse.tx - mouse.x) * ease;
            mouse.y += (mouse.ty - mouse.y) * ease;
            mouse.s += (mouse.on - mouse.s) * ease * 0.6;
            look.x += ((mouse.on ? mouse.tx / W * 2 - 1 : 0) - look.x) * ease * 0.3;
            look.y += ((mouse.on ? mouse.ty / H * 2 - 1 : 0) - look.y) * ease * 0.3;
            vel += (clamp(window.scrollY - lastScroll, -90, 90) - vel) * ease * 0.7;
            for (let i = 2; i < 9; i += 3) waves[i] += dt;
            if (!dragging) {
                dragVX *= exp(-dt * 2.2);
                dragYaw += dragVX * dt * 60;
                dragPitch *= exp(-dt * 1.6);
            }
            // Drop resolution and particle count on machines that can't keep up.
            if (gap < 0.25 && ++frames > 40) {
                slow = slow * 0.95 + (gap > 0.045 ? 0.05 : 0);
                if (slow > 0.7 && quality > 0.5) { quality -= 0.25; slow = 0; frames = 0; resize(); }
            }
        }
        lastScroll = window.scrollY;
        draw(reduced ? 1.2 : time);
        if (!reduced) wake();
    }
    function wake() { if (!raf && bufA && !document.hidden) raf = requestAnimationFrame(frame); }

    canvas.addEventListener('webglcontextlost', () => {
        document.documentElement.classList.remove('has-particles');
        canvas.remove();
        cancelAnimationFrame(raf);
        bufA = null;
    });
    document.addEventListener('visibilitychange', wake);
    new MutationObserver(wake).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('load', wake);

    resize();
    begin();
    wake();
})();
