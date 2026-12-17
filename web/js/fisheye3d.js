(function (global) {
    'use strict';

    const FONT_DISPLAY = '"Syne", "Orbitron", system-ui, sans-serif';
    const FONT_MONO = '"Share Tech Mono", monospace';

    const VERT_SRC = `
        attribute vec2 aPos;
        varying vec2 vUv;
        void main() {
            vUv = aPos * 0.5 + 0.5;
            gl_Position = vec4(aPos, 0.0, 1.0);
        }
    `;

    const FRAG_SRC = `
        precision mediump float;
        uniform sampler2D uTex;
        uniform float uAspect;
        uniform float uWarp;
        uniform float uAberration;
        uniform float uPeak;
        varying vec2 vUv;

        vec2 fisheyeMap(vec2 uv, float scaleMult) {
            vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
            float r = length(p);
            // Barrel / equidistant wide-angle fisheye projection:
            // Kept strictly within [0,1] bounds across 16:9 corners so zero rectangular seam ever shows
            float k0 = 0.77;
            float k1 = 0.21 + uWarp * 0.04;
            float factor = min(0.995, (k0 + k1 * r * r) * scaleMult);
            vec2 warped = p * factor;
            return warped / vec2(uAspect, 1.0) + 0.5;
        }

        vec4 sampleSafe(vec2 uv) {
            vec2 cuv = clamp(uv, 0.001, 0.999);
            return texture2D(uTex, cuv);
        }

        void main() {
            vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
            float r = length(p);

            // Refined radial RGB optical chromatic dispersion near outer lens curvature
            float ca = uAberration * r * r;
            vec2 uvR = fisheyeMap(vUv, 1.0 + ca);
            vec2 uvG = fisheyeMap(vUv, 1.0);
            vec2 uvB = fisheyeMap(vUv, 1.0 - ca);

            // Flip Y because Canvas2D upload is top-down
            uvR.y = 1.0 - uvR.y;
            uvG.y = 1.0 - uvG.y;
            uvB.y = 1.0 - uvB.y;

            float red = sampleSafe(uvR).r;
            float green = sampleSafe(uvG).g;
            float blue = sampleSafe(uvB).b;
            vec3 col = vec3(red, green, blue);

            // Soft wide-angle fisheye optical lens vignette
            float rimVignette = smoothstep(1.26, 0.62, r);
            col *= mix(0.45, 1.0, rimVignette);

            float ring = smoothstep(0.032, 0.0, abs(r - 0.96)) * (0.05 + uPeak * 0.06);
            col += vec3(0.45, 0.72, 1.0) * ring;

            gl_FragColor = vec4(col, 1.0);
        }
    `;

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function easeOutCubic(t) {
        const u = 1 - clamp(t, 0, 1);
        return 1 - u * u * u;
    }

    function wrapMod(val, span) {
        return ((val % span) + span) % span;
    }

    const STEP_QUADRANTS = [
        [-1, -0.75],
        [1, -0.65],
        [1, 0.75],
        [-1, 0.7],
        [0.85, -1],
        [-0.9, 0.95]
    ];

    function getStepVector(index) {
        // Distinct 3D path cycling cleanly across X, Y, and Z quadrants without overlapping center frame
        const k = Math.max(0, index);
        const q = STEP_QUADRANTS[k % STEP_QUADRANTS.length];
        const jx = Math.sin(k * 1.7 + 0.4) * 70;
        const jy = Math.cos(k * 1.3 + 0.8) * 50;
        const dx = q[0] * 620 + jx;
        const dy = q[1] * 415 + jy;
        const dz = 340 + (Math.sin(k * 1.4) * 0.5 + 0.5) * 140;
        const yaw = clamp(-dx * 0.00022, -0.16, 0.16);
        const pitch = clamp(dy * 0.00022, -0.12, 0.12);
        const roll = Math.sin(k * 1.85) * 0.08;
        return { dx, dy, dz, yaw, pitch, roll };
    }

    class Fisheye3DRenderer {
        constructor(displayCanvas) {
            this.displayCanvas = displayCanvas;
            this.sceneCanvas = document.createElement('canvas');
            this.sceneCtx = this.sceneCanvas.getContext('2d');

            this.gl = null;
            this.program = null;
            this.tex = null;
            this.uniforms = {};
            this._initWebGL();

            // Lyric memory & smooth zoom-out camera progress
            this.lineMemory = new Map();
            this.lastSongKey = '';
            this.targetIndex = 0;
            this.u = 0;
            this.uVel = 0;
            this.prevUpdateMs = performance.now();

            // Interactive pointer X/Y/Z parallax
            this.pointerX = 0;
            this.pointerY = 0;
            this._onPointerMove = (ev) => {
                const vw = Math.max(1, window.innerWidth);
                const vh = Math.max(1, window.innerHeight);
                this.pointerX = clamp((ev.clientX / vw) * 2 - 1, -1, 1);
                this.pointerY = clamp((ev.clientY / vh) * 2 - 1, -1, 1);
            };
            window.addEventListener('pointermove', this._onPointerMove, { passive: true });

            // 3D volumetric particles inside a wrapping 3D cube (X, Y, Z)
            this.particles = Array.from({ length: 110 }, (_, i) => ({
                x: (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1 * 2200 - 1100,
                y: (Math.sin(i * 78.233) * 29431.123 % 1 + 1) % 1 * 1500 - 750,
                z: (Math.sin(i * 39.425) * 19283.711 % 1 + 1) % 1 * 1800,
                size: 1.1 + (i % 5) * 0.65,
                tintIdx: i % 3
            }));

            this._wordMeasureCache = new Map();
        }

        destroy() {
            window.removeEventListener('pointermove', this._onPointerMove);
            if (this.gl && this.tex) {
                this.gl.deleteTexture(this.tex);
            }
        }

        _initWebGL() {
            try {
                const gl = this.displayCanvas.getContext('webgl', {
                    alpha: false,
                    antialias: true,
                    premultipliedAlpha: false
                }) || this.displayCanvas.getContext('experimental-webgl');
                if (!gl) return;

                const compile = (type, src) => {
                    const sh = gl.createShader(type);
                    gl.shaderSource(sh, src);
                    gl.compileShader(sh);
                    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                        gl.deleteShader(sh);
                        return null;
                    }
                    return sh;
                };

                const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
                const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
                if (!vs || !fs) return;

                const prog = gl.createProgram();
                gl.attachShader(prog, vs);
                gl.attachShader(prog, fs);
                gl.linkProgram(prog);
                if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

                const buf = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
                    -1, -1, 1, -1, -1, 1,
                    -1, 1, 1, -1, 1, 1
                ]), gl.STATIC_DRAW);

                const aPos = gl.getAttribLocation(prog, 'aPos');
                gl.enableVertexAttribArray(aPos);
                gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

                const tex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

                this.gl = gl;
                this.program = prog;
                this.tex = tex;
                this.uniforms = {
                    uTex: gl.getUniformLocation(prog, 'uTex'),
                    uAspect: gl.getUniformLocation(prog, 'uAspect'),
                    uWarp: gl.getUniformLocation(prog, 'uWarp'),
                    uAberration: gl.getUniformLocation(prog, 'uAberration'),
                    uPeak: gl.getUniformLocation(prog, 'uPeak')
                };
            } catch (_) {
                this.gl = null;
            }
        }

        _syncLyrics(ls, songKey, fallbackTitle) {
            if (songKey !== this.lastSongKey) {
                this.lastSongKey = songKey;
                this.lineMemory.clear();
                this.targetIndex = 0;
                this.u = 0;
                this.uVel = 0;
            }

            const idx = (typeof ls.index === 'number' && ls.index >= 0) ? ls.index : 0;
            const activeText = ls.isInstrumental
                ? (fallbackTitle || '♪')
                : ((ls.activeText || '').trim() || (fallbackTitle || '♪'));

            this.lineMemory.set(idx, activeText);
            if (idx > 0 && ls.prevText && ls.prevText.trim()) {
                this.lineMemory.set(idx - 1, ls.prevText.trim());
            }
            if (ls.nextText && ls.nextText.trim()) {
                this.lineMemory.set(idx + 1, ls.nextText.trim());
            }

            // Trim far history to keep Map compact
            if (this.lineMemory.size > 48) {
                for (const key of this.lineMemory.keys()) {
                    if (key < idx - 12 || key > idx + 12) this.lineMemory.delete(key);
                }
            }

            // If initial boot or user scrubbed far away, settle cleanly on target index
            if (Math.abs(idx - this.u) > 2.5) {
                this.u = idx;
                this.uVel = 0;
            }
            this.targetIndex = idx;
        }

        _project3D(wx, wy, wz, cam, cx, cy, focal) {
            // Translate into camera space
            const tx = wx - cam.x;
            const ty = wy - cam.y;
            const tz = wz - cam.z;

            // Rotate by Yaw (Y-axis), Pitch (X-axis), Roll (Z-axis)
            const cyaw = Math.cos(cam.yaw), syaw = Math.sin(cam.yaw);
            const x1 = tx * cyaw - tz * syaw;
            const z1 = tx * syaw + tz * cyaw;

            const cpit = Math.cos(cam.pitch), spit = Math.sin(cam.pitch);
            const y2 = ty * cpit - z1 * spit;
            const z2 = ty * spit + z1 * cpit;

            const crol = Math.cos(cam.roll), srol = Math.sin(cam.roll);
            const x3 = x1 * crol - y2 * srol;
            const y3 = x1 * srol + y2 * crol;

            if (z2 <= 45) return null;
            const p = focal / z2;
            return {
                x: cx + x3 * p,
                y: cy + y3 * p,
                scale: p,
                depth: z2,
                rx: x3,
                ry: y3
            };
        }

        _wrapLyricLines(ctx, text, maxW, fontSize) {
            ctx.font = `800 ${fontSize}px ${FONT_DISPLAY}`;
            const words = text.split(/\s+/).filter(Boolean);
            if (words.length === 0) return ['♪'];
            const lines = [];
            let cur = words[0];
            for (let i = 1; i < words.length; i++) {
                const candidate = cur + ' ' + words[i];
                if (ctx.measureText(candidate).width <= maxW) {
                    cur = candidate;
                } else {
                    lines.push(cur);
                    cur = words[i];
                }
            }
            lines.push(cur);
            return lines;
        }

        render(vw, vh, dpr, ctxData) {
            const now = performance.now();
            const dt = Math.min(0.05, Math.max(0.001, (now - this.prevUpdateMs) / 1000));
            this.prevUpdateMs = now;

            const ls = ctxData.lyricState || {};
            const songKey = (ctxData.title || '') + '|' + (ctxData.artist || '');
            this._syncLyrics(ls, songKey, ctxData.title || '♪');

            // Overdamped spring (damping > 2*sqrt(stiffness)) so camera NEVER overshoots past targetIndex
            const stiffness = 38;
            const damping = 15.2;
            const prevSign = Math.sign(this.targetIndex - this.u);
            const force = (this.targetIndex - this.u) * stiffness;
            this.uVel += (force - this.uVel * damping) * dt;
            this.u += this.uVel * dt;
            if (prevSign !== 0 && Math.sign(this.targetIndex - this.u) !== prevSign) {
                this.u = this.targetIndex;
                this.uVel = 0;
            }
            if (Math.abs(this.targetIndex - this.u) < 0.0008 && Math.abs(this.uVel) < 0.001) {
                this.u = this.targetIndex;
                this.uVel = 0;
            }

            const speed = Math.abs(this.uVel);
            const peak = ctxData.peak || 0;
            const tSec = now * 0.001;

            const cw = Math.max(2, Math.floor(vw * dpr));
            const ch = Math.max(2, Math.floor(vh * dpr));
            if (this.sceneCanvas.width !== cw || this.sceneCanvas.height !== ch) {
                this.sceneCanvas.width = cw;
                this.sceneCanvas.height = ch;
            }
            if (this.displayCanvas.width !== cw || this.displayCanvas.height !== ch) {
                this.displayCanvas.width = cw;
                this.displayCanvas.height = ch;
            }

            // Album-harmonized color palette
            const pal = ctxData.palette || {};
            const c1 = pal.c1 || [56, 189, 248];
            const c2 = pal.c2 || [139, 92, 246];
            const accentCss = `rgb(${c1[0]}, ${c1[1]}, ${c1[2]})`;
            const secCss = `rgb(${c2[0]}, ${c2[1]}, ${c2[2]})`;

            const sctx = this.sceneCtx;
            sctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            // Deep cinema backdrop tinted subtly by album colors
            const bgGrad = sctx.createRadialGradient(
                vw * 0.5, vh * 0.48, 20,
                vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.72
            );
            bgGrad.addColorStop(0, `rgb(${Math.round(14 + c2[0] * 0.09)}, ${Math.round(18 + c2[1] * 0.09)}, ${Math.round(36 + c2[2] * 0.14)})`);
            bgGrad.addColorStop(0.65, `rgb(${Math.round(6 + c1[0] * 0.04)}, ${Math.round(8 + c1[1] * 0.04)}, ${Math.round(18 + c1[2] * 0.06)})`);
            bgGrad.addColorStop(1, '#03040a');
            sctx.fillStyle = bgGrad;
            sctx.fillRect(0, 0, vw, vh);

            // Interpolated camera X, Y, Z & orientation between lyric nodes
            const baseIdx = Math.floor(this.u);
            const frac = this.u - baseIdx;
            const sPrev = getStepVector(baseIdx);
            const sNext = getStepVector(baseIdx + 1);

            // Continuous 3-axis camera motion (X horizontal sweep, Y vertical crane, Z zoom-out pull)
            const zoomOutSurge = Math.sin(frac * Math.PI) * 155;
            const cam = {
                x: Math.sin(tSec * 0.65) * 20 + this.pointerX * 42 + Math.sin(frac * Math.PI) * sNext.dx * 0.16,
                y: Math.cos(tSec * 0.52) * 16 + this.pointerY * 30 + Math.sin(frac * Math.PI) * sNext.dy * 0.16,
                z: -zoomOutSurge + Math.sin(tSec * 0.88) * 28 - peak * 48,
                yaw: Math.sin(tSec * 0.46) * 0.032 - this.pointerX * 0.065 + lerp(sPrev.yaw, sNext.yaw, frac) * 0.18 + this.uVel * 0.035,
                pitch: Math.cos(tSec * 0.39) * 0.028 + this.pointerY * 0.055 + lerp(sPrev.pitch, sNext.pitch, frac) * 0.18,
                roll: Math.sin(tSec * 0.31) * 0.022 + Math.sin(frac * Math.PI) * sNext.roll + this.uVel * 0.03
            };

            const cx = vw * 0.5;
            const cy = vh * 0.5;
            const focal = Math.min(vw, vh) * 0.82;
            const Z_FOCUS = focal; // At z = Z_FOCUS, projected scale === 1.0

            // 1. Draw 3D Curved Spatial Grid (lines split into segments so fisheye shader bends them cleanly!)
            this._draw3DSpatialGrid(sctx, cam, cx, cy, focal, Z_FOCUS, c1, c2, peak, tSec);

            // 2. Draw 3D Infinite-Wrap Dust & Bokeh Motes moving along X, Y, Z
            this._draw3DParticles(sctx, cam, cx, cy, focal, c1, c2, peak, tSec);

            // 3. Build 3D lyric nodes in window [baseIdx - 2 .. targetIndex]
            //    Strictly omit future/next lyrics (k > targetIndex) so they never block the active frame
            const minK = Math.max(0, baseIdx - 2);
            const maxK = this.targetIndex;
            const nodes = [];

            // Accumulate relative X/Y/Z trajectory anchored so d = 0 sits cleanly at (0, 0, Z_FOCUS)
            for (let k = minK; k <= maxK; k++) {
                if (k > this.targetIndex) continue;
                const text = this.lineMemory.get(k);
                if (!text) continue;

                const d = k - this.u; // d < 0: previous zoomed-out lyrics; d -> 0: active entering/centered lyric

                // Compute smooth accumulated X/Y/Z displacement relative to continuous u
                let rx = 0;
                let ry = 0;
                let rz = Z_FOCUS;

                if (k < this.u) {
                    const stepStart = Math.floor(this.u);
                    // Camera pulls back along +Z and shifts across X/Y so past lines shrink cleanly into outer quadrants
                    for (let m = k + 1; m <= stepStart + 1; m++) {
                        const sv = getStepVector(m);
                        const w = (m <= stepStart)
                            ? (m === k + 1 ? Math.min(1, this.u - k) : 1)
                            : Math.max(0, this.u - stepStart);
                        const depthShrink = Math.pow(0.62, Math.max(0, this.u - m));
                        rx -= sv.dx * w * depthShrink;
                        ry -= sv.dy * w * depthShrink;
                    }
                    rz = Z_FOCUS + (-d) * 420;
                } else if (k > this.u) {
                    // Only the currently activating lyric (k === targetIndex) glides smoothly in from slight offset
                    const sv = getStepVector(k);
                    const tIn = Math.min(1, d);
                    rx += sv.dx * 0.36 * tIn;
                    ry += sv.dy * 0.36 * tIn;
                    rz = Z_FOCUS + tIn * 140;
                }

                const proj = this._project3D(rx, ry, rz, cam, cx, cy, focal);
                if (!proj) continue;

                // Alpha envelope: past lines softly recede in depth; entering line stays hidden until camera pulls clear
                let alpha = 1;
                if (d < 0) {
                    alpha = clamp(0.62 - Math.abs(d) * 0.25, 0.08, 0.62);
                } else if (d > 0) {
                    alpha = clamp((0.72 - d) / 0.72, 0.0, 1);
                }

                const combinedScale = clamp(
                    proj.scale * (k < this.u ? Math.pow(0.76, Math.max(0, -d)) : (1 + Math.min(0.14, d * 0.14))),
                    0.14,
                    1.25
                );
                nodes.push({
                    k,
                    d,
                    text,
                    wx: rx,
                    wy: ry,
                    wz: rz,
                    proj,
                    scale: combinedScale,
                    alpha,
                    isActive: k === this.targetIndex
                });
            }

            // Sort back-to-front by camera depth so distant zoomed-out lyrics layer cleanly behind closer ones
            nodes.sort((a, b) => b.proj.depth - a.proj.depth);

            // 4. Draw luminous 3D flight tether connecting sequential nodes along X, Y, Z
            const orderedByIdx = nodes.slice().sort((a, b) => a.k - b.k);
            for (let i = 0; i < orderedByIdx.length - 1; i++) {
                const nA = orderedByIdx[i];
                const nB = orderedByIdx[i + 1];
                if (nB.k !== nA.k + 1) continue;
                this._draw3DTether(sctx, nA, nB, cam, cx, cy, focal, c1, c2, Math.min(nA.alpha, nB.alpha));
            }

            // 5. Render each 3D lyric plane
            const karaokeChars = typeof ls.karaokeCharCount === 'number' ? ls.karaokeCharCount : 9999;
            for (const n of nodes) {
                if (n.alpha <= 0.02) continue;
                this._draw3DLyricNode(sctx, n, vw, vh, accentCss, secCss, c1, peak, n.isActive ? karaokeChars : -1);
            }

            // 6. Apply WebGL Fisheye Optical Shader (with automatic 2D fallback)
            if (this.gl && this.program) {
                const gl = this.gl;
                gl.viewport(0, 0, cw, ch);
                gl.useProgram(this.program);

                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, this.tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sceneCanvas);

                gl.uniform1i(this.uniforms.uTex, 0);
                gl.uniform1f(this.uniforms.uAspect, cw / ch);
                gl.uniform1f(this.uniforms.uWarp, clamp(0.28 + speed * 0.25 + peak * 0.18, 0.2, 0.95));
                gl.uniform1f(this.uniforms.uAberration, clamp(0.0025 + speed * 0.007 + peak * 0.0035, 0.002, 0.015));
                gl.uniform1f(this.uniforms.uPeak, peak);

                gl.drawArrays(gl.TRIANGLES, 0, 6);
            } else {
                const dctx = this.displayCanvas.getContext('2d');
                if (dctx) {
                    dctx.setTransform(1, 0, 0, 1, 0, 0);
                    dctx.drawImage(this.sceneCanvas, 0, 0, cw, ch);
                }
            }
        }

        _draw3DSpatialGrid(ctx, cam, cx, cy, focal, Z_FOCUS, c1, c2, peak, tSec) {
            ctx.save();
            // Draw floor & ceiling perspective planes across Z + side guide rails so X/Y/Z motion is crystal clear
            const stepZ = 220;
            const zPhase = wrapMod(-cam.z, stepZ);
            const planesY = [-390, 390];
            const halfW = 1150;

            for (const py of planesY) {
                for (let zi = 0; zi < 8; zi++) {
                    const wz = 150 + zi * stepZ + zPhase;
                    const fade = clamp(1 - zi / 8, 0.04, 0.32) * (0.85 + peak * 0.4);
                    ctx.strokeStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${fade.toFixed(3)})`;
                    ctx.lineWidth = 1.1;
                    ctx.beginPath();
                    let started = false;
                    for (let s = -6; s <= 6; s++) {
                        const wx = s * (halfW / 6) - wrapMod(cam.x, 190);
                        const p = this._project3D(wx, py, wz, cam, cx, cy, focal);
                        if (!p) { started = false; continue; }
                        if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                        else ctx.lineTo(p.x, p.y);
                    }
                    ctx.stroke();
                }

                for (let xi = -4; xi <= 4; xi++) {
                    const wx = xi * 240 - wrapMod(cam.x, 240);
                    const fade = 0.14 + peak * 0.12;
                    ctx.strokeStyle = `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${fade.toFixed(3)})`;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    let started = false;
                    for (let zi = 0; zi <= 10; zi++) {
                        const wz = 120 + zi * 175;
                        const p = this._project3D(wx, py, wz, cam, cx, cy, focal);
                        if (!p) { started = false; continue; }
                        if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                        else ctx.lineTo(p.x, p.y);
                    }
                    ctx.stroke();
                }
            }

            // Concentric 3D optical tunnel rings spaced along Z (naturally bent into fisheye arcs!)
            const ringStep = 320;
            const ringPhase = wrapMod(-cam.z + tSec * 45, ringStep);
            for (let ri = 0; ri < 5; ri++) {
                const wz = 180 + ri * ringStep + ringPhase;
                const rad = 520 + (ri % 2) * 140;
                const alpha = clamp((1 - ri / 5) * (0.14 + peak * 0.16), 0.03, 0.3);
                ctx.strokeStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${alpha.toFixed(3)})`;
                ctx.lineWidth = 1.25;
                ctx.beginPath();
                let started = false;
                for (let a = 0; a <= 36; a++) {
                    const th = (a / 36) * Math.PI * 2;
                    const p = this._project3D(Math.cos(th) * rad, Math.sin(th) * rad * 0.72, wz, cam, cx, cy, focal);
                    if (!p) { started = false; continue; }
                    if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                    else ctx.lineTo(p.x, p.y);
                }
                ctx.stroke();
            }
            ctx.restore();
        }

        _draw3DParticles(ctx, cam, cx, cy, focal, c1, c2, peak, tSec) {
            ctx.save();
            for (const pt of this.particles) {
                const wx = wrapMod(pt.x - cam.x + 1100, 2200) - 1100 + cam.x;
                const wy = wrapMod(pt.y - cam.y + 750, 1500) - 750 + cam.y;
                const wz = wrapMod(pt.z - cam.z - tSec * 55, 1800) + 90 + cam.z;
                const p = this._project3D(wx, wy, wz, cam, cx, cy, focal);
                if (!p) continue;
                const r = clamp(pt.size * p.scale * (1 + peak * 0.6), 0.6, 5.2);
                const alpha = clamp((1 - p.depth / 1900) * 0.65, 0.05, 0.75);
                const rgb = pt.tintIdx === 0 ? c1 : (pt.tintIdx === 1 ? c2 : [235, 244, 255]);
                ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }

        _draw3DTether(ctx, nA, nB, cam, cx, cy, focal, c1, c2, alpha) {
            if (alpha <= 0.04) return;
            ctx.save();
            ctx.strokeStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${(alpha * 0.42).toFixed(3)})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            let started = false;
            const segs = 14;
            for (let i = 0; i <= segs; i++) {
                const t = i / segs;
                const arcLift = Math.sin(t * Math.PI) * 90;
                const wx = lerp(nA.wx, nB.wx, t);
                const wy = lerp(nA.wy, nB.wy, t) - arcLift;
                const wz = lerp(nA.wz, nB.wz, t);
                const p = this._project3D(wx, wy, wz, cam, cx, cy, focal);
                if (!p) { started = false; continue; }
                if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                else ctx.lineTo(p.x, p.y);
            }
            ctx.stroke();
            ctx.restore();
        }

        _draw3DLyricNode(ctx, node, vw, vh, accentCss, secCss, c1, peak, karaokeChars) {
            const sc = node.scale;
            const px = node.proj.x;
            const py = node.proj.y;

            const baseFont = clamp(Math.min(vw * 0.038, vh * 0.062), 24, 52);
            const fontSize = Math.round(baseFont * sc);
            if (fontSize < 9) return;

            const maxTextW = Math.min(vw * 0.50, 620) * Math.max(0.45, Math.min(1.45, sc));
            const lines = this._wrapLyricLines(ctx, node.text, maxTextW, fontSize);
            const lineHeight = fontSize * 1.16;
            const totalH = lines.length * lineHeight;

            // Measure widest wrapped line for crisp 3D spatial bracket frame
            ctx.font = `800 ${fontSize}px ${FONT_DISPLAY}`;
            let maxLineW = 0;
            for (const line of lines) {
                const w = ctx.measureText(line).width;
                if (w > maxLineW) maxLineW = w;
            }

            const padX = Math.max(16, fontSize * 0.45);
            const padY = Math.max(12, fontSize * 0.32);
            const boxW = maxLineW + padX * 2;
            const boxH = totalH + padY * 2;
            const bx = px - boxW * 0.5;
            const by = py - boxH * 0.5;

            ctx.save();
            ctx.globalAlpha = node.alpha;

            // Slight beat zoom pulse on active plane
            if (node.isActive && peak > 0.01) {
                const pScale = 1 + peak * 0.032;
                ctx.translate(px, py);
                ctx.scale(pScale, pScale);
                ctx.translate(-px, -py);
            }

            // Glass spatial frame behind lyric so zooming out in 3D reads immediately
            ctx.fillStyle = node.isActive
                ? `rgba(${Math.round(12 + c1[0] * 0.07)}, ${Math.round(16 + c1[1] * 0.07)}, ${Math.round(30 + c1[2] * 0.1)}, 0.44)`
                : 'rgba(8, 12, 24, 0.34)';
            ctx.strokeStyle = node.isActive
                ? `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.58 + peak * 0.28})`
                : 'rgba(180, 210, 255, 0.24)';
            ctx.lineWidth = Math.max(1, 1.8 * Math.min(1.3, sc));

            const rad = Math.max(6, 18 * Math.min(1.3, sc));
            ctx.beginPath();
            if (ctx.roundRect) {
                ctx.roundRect(bx, by, boxW, boxH, rad);
            } else {
                ctx.rect(bx, by, boxW, boxH);
            }
            ctx.fill();
            ctx.stroke();

            // Corner optical reticle ticks (enhance 3D fisheye spatial feel)
            const tick = Math.max(5, 12 * Math.min(1.3, sc));
            ctx.strokeStyle = node.isActive ? accentCss : 'rgba(220, 235, 255, 0.5)';
            ctx.lineWidth = Math.max(1.2, 2.2 * Math.min(1.2, sc));
            ctx.beginPath();
            // Top-left & Bottom-right brackets
            ctx.moveTo(bx, by + tick); ctx.lineTo(bx, by); ctx.lineTo(bx + tick, by);
            ctx.moveTo(bx + boxW - tick, by + boxH); ctx.lineTo(bx + boxW, by + boxH); ctx.lineTo(bx + boxW, by + boxH - tick);
            ctx.stroke();

            // Subtle Z-depth tag on non-active planes
            if (fontSize >= 14) {
                ctx.font = `600 ${Math.max(9, Math.round(fontSize * 0.22))}px ${FONT_MONO}`;
                ctx.fillStyle = node.isActive ? accentCss : 'rgba(190, 215, 255, 0.65)';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'bottom';
                ctx.fillText(`Z:${Math.round(node.wz)}  #${node.k + 1}`, bx + padX * 0.55, by - 4 * Math.min(1.2, sc));
            }

            // Draw wrapped 3D typography with per-character karaoke glow on the active lyric
            ctx.font = `800 ${fontSize}px ${FONT_DISPLAY}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            let charCursor = 0;
            const startY = py - totalH * 0.5 + lineHeight * 0.5;

            for (let li = 0; li < lines.length; li++) {
                const line = lines[li];
                const ly = startY + li * lineHeight;

                if (node.isActive && karaokeChars >= 0) {
                    const lineW = ctx.measureText(line).width;
                    let drawX = px - lineW * 0.5;
                    ctx.textAlign = 'left';

                    const words = line.split(/(\s+)/);
                    for (const part of words) {
                        const partLen = part.length;
                        const partW = ctx.measureText(part).width;
                        const midIdx = charCursor + partLen * 0.5;
                        const sung = midIdx <= karaokeChars;

                        if (sung) {
                            ctx.shadowColor = accentCss;
                            ctx.shadowBlur = Math.max(8, fontSize * (0.28 + peak * 0.22));
                            ctx.fillStyle = '#ffffff';
                        } else {
                            ctx.shadowColor = 'rgba(0,0,0,0.65)';
                            ctx.shadowBlur = Math.max(4, fontSize * 0.14);
                            ctx.fillStyle = 'rgba(226, 236, 255, 0.56)';
                        }
                        ctx.fillText(part, drawX, ly);
                        drawX += partW;
                        charCursor += partLen;
                    }
                    // Account for word wrap space
                    charCursor += 1;
                } else {
                    ctx.shadowColor = 'rgba(0,0,0,0.7)';
                    ctx.shadowBlur = Math.max(4, fontSize * 0.16);
                    ctx.fillStyle = node.d < 0 ? 'rgba(218, 232, 255, 0.85)' : `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, 0.9)`;
                    ctx.fillText(line, px, ly);
                }
            }

            ctx.restore();
        }
    }

    global.Fisheye3DRenderer = Fisheye3DRenderer;
})(window);
