(function (global) {
    'use strict';

    const FONT_STACK = '"Playfair Display", Georgia, serif';

    // Multi-colored Type Garden rose palettes (petal fill + contrasting inner spiral line)
    const ROSE_PALETTES = [
        { fill: '#FF1400', rgb: [255, 20, 0], line: '#FFB4A8', hue: 5 },      // Iconic Type Garden Crimson + Peach
        { fill: '#FFF1E0', rgb: [255, 241, 224], line: '#FF3B1F', hue: 32 }, // Cream Ivory + Coral
        { fill: '#FFB7C5', rgb: [255, 183, 197], line: '#FFFFFF', hue: 348 },// Sakura Blush + White
        { fill: '#FF8A00', rgb: [255, 138, 0], line: '#FFE2B8', hue: 33 },   // Marigold + Warm Cream
        { fill: '#E63CFF', rgb: [230, 60, 255], line: '#F9D1FF', hue: 292 }, // Orchid + Pale Lilac
        { fill: '#FFD23F', rgb: [255, 210, 63], line: '#FFF6E8', hue: 46 },  // Sunburst Gold + Ivory
        { fill: '#C8104E', rgb: [200, 16, 78], line: '#FFD1DF', hue: 340 },  // Deep Berry + Rose Silk
        { fill: '#63B3FF', rgb: [99, 179, 255], line: '#EEF7FF', hue: 209 }  // Periwinkle Blue + Mist
    ];

    // High-contrast Type Garden editorial colorways (bg + words + stems + HUD)
    // Rotated automatically every 5-10 words
    const GARDEN_THEMES = [
        { name: 'crimson',    bg: [188, 18, 28],  text: [255, 248, 242], stem: [45, 91, 255],   bar: [255, 158, 171], hue: 356 },
        { name: 'cream',      bg: [246, 234, 210],text: [217, 30, 24],   stem: [28, 63, 184],   bar: [217, 30, 24],   hue: 40 },
        { name: 'forest',     bg: [14, 59, 44],   text: [255, 184, 206], stem: [188, 238, 64],  bar: [188, 238, 64],  hue: 160 },
        { name: 'cobalt',     bg: [24, 52, 184],  text: [255, 214, 70],  stem: [255, 82, 54],   bar: [255, 214, 70],  hue: 229 },
        { name: 'plum',       bg: [72, 18, 88],   text: [198, 255, 224], stem: [255, 114, 43],  bar: [255, 159, 104], hue: 286 },
        { name: 'blush',      bg: [255, 214, 224],text: [124, 12, 38],   stem: [13, 128, 110],  bar: [124, 12, 38],   hue: 345 },
        { name: 'obsidian',   bg: [20, 19, 26],   text: [255, 92, 122],  stem: [63, 224, 140],  bar: [63, 224, 140],  hue: 249 },
        { name: 'terracotta', bg: [201, 66, 24],  text: [255, 242, 178], stem: [20, 34, 92],    bar: [255, 242, 178], hue: 14 },
        { name: 'ochre',      bg: [232, 166, 18], text: [52, 14, 38],    stem: [27, 63, 178],   bar: [52, 14, 38],    hue: 42 },
        { name: 'sage',       bg: [44, 74, 34],   text: [246, 220, 255], stem: [255, 68, 56],   bar: [246, 220, 255], hue: 105 }
    ];

    function lerpRgb(a, b, t, lift = 0) {
        const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
        return [
            clamp(a[0] + (b[0] - a[0]) * t + lift),
            clamp(a[1] + (b[1] - a[1]) * t + lift),
            clamp(a[2] + (b[2] - a[2]) * t + lift)
        ];
    }

    function rgbCss(rgb, alpha = 1) {
        return alpha >= 1
            ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
            : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
    }

    function relLum(rgb) {
        return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    }

    function rgbDist(a, b) {
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }

    function hHash(n) {
        const x = Math.sin(n) * 43758.5453;
        return x - Math.floor(x);
    }

    function spr(t, k = 7, w = 16) {
        if (t <= 0) return 0;
        return 1 - Math.exp(-t * k) * Math.cos(t * w);
    }

    function eo(t) {
        if (t <= 0) return 0;
        if (t >= 1) return 1;
        return 1 - Math.pow(1 - t, 3);
    }

    function createRng(seed) {
        let s = seed | 0;
        return () => {
            s = (s + 0x6D2B79F5) | 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function bez(a, b, c, d, n) {
        const P = [];
        for (let i = 0; i <= n; i++) {
            const t = i / n, u = 1 - t;
            P.push([
                u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
                u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]
            ]);
        }
        return P;
    }

    function atPt(P, u) {
        const n = P.length;
        const i = Math.min(n - 2, Math.max(1, Math.round(u * (n - 1))));
        return [P[i], Math.atan2(P[i + 1][1] - P[i - 1][1], P[i + 1][0] - P[i - 1][0])];
    }

    function jit(id, f, amp) {
        if (!amp) return [0, 0, 0];
        return [
            (hHash(id * 1.37 + f * 7.13) * 2 - 1) * amp,
            (hHash(id * 2.71 + f * 3.11) * 2 - 1) * amp,
            (hHash(id * 5.3 + f * 1.7) * 2 - 1) * 0.035
        ];
    }

    function drawSmoothPath(ctx, p, closed) {
        const n = p.length;
        if (n < 2) return;
        const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (closed) {
            const s = mid(p[n - 1], p[0]);
            ctx.moveTo(s[0], s[1]);
            for (let i = 0; i < n; i++) {
                const q = mid(p[i], p[(i + 1) % n]);
                ctx.quadraticCurveTo(p[i][0], p[i][1], q[0], q[1]);
            }
            ctx.closePath();
        } else {
            ctx.moveTo(p[0][0], p[0][1]);
            for (let i = 1; i < n - 1; i++) {
                const q = mid(p[i], p[i + 1]);
                ctx.quadraticCurveTo(p[i][0], p[i][1], q[0], q[1]);
            }
            ctx.lineTo(p[n - 1][0], p[n - 1][1]);
        }
    }

    function fillPoly(ctx, p, col) {
        ctx.beginPath();
        drawSmoothPath(ctx, p, true);
        ctx.fillStyle = col;
        ctx.fill();
    }

    function strokePoly(ctx, p, col, w) {
        ctx.beginPath();
        drawSmoothPath(ctx, p, false);
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
    }

    function strokeRange(ctx, P, a, b, col, w) {
        const n = P.length - 1;
        if (n < 1) return;
        const ia = a * n, ib = b * n;
        const lerp = t => {
            const i = Math.min(n - 1, Math.max(0, Math.floor(t)));
            const f = t - i;
            return [P[i][0] + (P[i + 1][0] - P[i][0]) * f, P[i][1] + (P[i + 1][1] - P[i][1]) * f];
        };
        const pts = [lerp(ia)];
        for (let i = Math.floor(ia) + 1; i < ib; i++) pts.push(P[i]);
        pts.push(lerp(ib));
        if (pts.length >= 2) strokePoly(ctx, pts, col, w);
    }

    function makeVine(base, dir, len, amp, waves, ph, bend, n) {
        n = n || 36;
        const P = [[base[0], base[1]]];
        const step = len / n;
        let x = base[0], y = base[1];
        for (let i = 1; i <= n; i++) {
            const u = i / n;
            const a = dir + bend * u + amp * Math.sin(u * Math.PI * waves + ph) * Math.min(1, u * 3);
            x += Math.cos(a) * step;
            y += Math.sin(a) * step;
            P.push([x, y]);
        }
        return P;
    }

    function addCurl(P, sign, rad) {
        const n = P.length;
        const e = P[n - 1];
        const a = Math.atan2(e[1] - P[n - 2][1], e[0] - P[n - 2][0]);
        const c = [e[0] - Math.sin(a) * sign * rad, e[1] + Math.cos(a) * sign * rad];
        const a0 = Math.atan2(e[1] - c[1], e[0] - c[0]);
        for (let i = 1; i <= 14; i++) {
            const u = i / 14;
            const t = a0 + sign * u * Math.PI * 1.6;
            const rr = rad * (1 - 0.5 * u);
            P.push([c[0] + Math.cos(t) * rr, c[1] + Math.sin(t) * rr]);
        }
        return P;
    }

    function buildWeave(r, startLayer) {
        const cuts = [];
        const nc = 1 + Math.floor(r() * 3);
        for (let i = 0; i < nc; i++) cuts.push(0.15 + r() * 0.7);
        cuts.sort((a, b) => a - b);
        const segs = [];
        let u0 = 0, layer = startLayer;
        for (const c of cuts) {
            if (c <= u0) continue;
            segs.push({ u0, u1: c, layer });
            if (r() < 0.25) {
                u0 = Math.min(0.98, c + 0.02 + r() * 0.03);
            } else {
                u0 = c;
            }
            layer = 1 - layer;
        }
        segs.push({ u0, u1: 1, layer });
        return segs;
    }

    function layerAt(segs, u) {
        for (const s of segs) if (u >= s.u0 && u <= s.u1) return s.layer;
        return segs[segs.length - 1].layer;
    }

    function rgbToHue(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max === min) return 355;
        const d = max - min;
        let h;
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
        else if (max === g) h = ((b - r) / d + 2);
        else h = ((r - g) / d + 4);
        return h * 60;
    }

    class TypeGardenRenderer {
        constructor(canvasEl) {
            this.canvas = canvasEl;
            this.ctx = canvasEl.getContext('2d');
            this.widthCache = {};
            this.letters = [];
            this.S = 90;
            this.lastLineKey = '';
            this.t0 = performance.now();
            this.bgHue = 355;

            // Periodic 5-10 word colorway state
            this._lastSongKey = '';
            this._wordSteps = 0;
            this._nextShiftWords = this._rollShiftInterval();
            this._themeIndex = 0;
            this._prevThemeIndex = 0;
            this._themeTransitionMs = 0;
            this._themeLockedToAlbum = false;
        }

        _rollShiftInterval() {
            return 5 + Math.floor(Math.random() * 6); // 5..10 words inclusive
        }

        _closestThemeForHue(hue) {
            let bestIdx = 0;
            let bestDiff = 999;
            for (let i = 0; i < GARDEN_THEMES.length; i++) {
                const diff = Math.min(Math.abs(GARDEN_THEMES[i].hue - hue), 360 - Math.abs(GARDEN_THEMES[i].hue - hue));
                if (diff < bestDiff) {
                    bestDiff = diff;
                    bestIdx = i;
                }
            }
            return bestIdx;
        }

        _advanceTheme() {
            const total = GARDEN_THEMES.length;
            const prevPrev = this._prevThemeIndex;
            this._prevThemeIndex = this._themeIndex;
            const candidates = [];
            for (let i = 0; i < total; i++) {
                if (i !== this._themeIndex && i !== prevPrev) candidates.push(i);
            }
            const pickPool = candidates.length > 0 ? candidates : [((this._themeIndex + 1) % total)];
            this._themeIndex = pickPool[Math.floor(Math.random() * pickPool.length)];
            this._themeTransitionMs = performance.now();
        }

        measureCharWidth(ch) {
            if (this.widthCache[ch] != null) return this.widthCache[ch];
            this.ctx.font = `700 100px ${FONT_STACK}`;
            let w = this.ctx.measureText(ch).width / 100;
            if (ch === ' ') w *= 1.35;
            return (this.widthCache[ch] = w);
        }

        pickRosePalette(r, bgHue) {
            const theme = GARDEN_THEMES[this._themeIndex] || GARDEN_THEMES[0];
            const bgLum = relLum(theme.bg);
            const strong = ROSE_PALETTES.filter(p => {
                const bgDist = rgbDist(p.rgb, theme.bg);
                const lumDiff = Math.abs(relLum(p.rgb) - bgLum);
                const textDist = rgbDist(p.rgb, theme.text);
                return bgDist >= 145 && lumDiff >= 0.16 && textDist >= 75;
            });
            const fallback = ROSE_PALETTES.filter(p => {
                const diff = Math.min(Math.abs(p.hue - bgHue), 360 - Math.abs(p.hue - bgHue));
                return diff >= 24 && rgbDist(p.rgb, theme.bg) >= 110;
            });
            const pool = strong.length > 0 ? strong : (fallback.length > 0 ? fallback : ROSE_PALETTES);
            return pool[Math.floor(r() * pool.length)];
        }

        growStem(r, E, nid, chWidth, o, bgHue) {
            const len = o.len || 0.72;
            const P = o.pts || makeVine(
                o.base,
                o.dir,
                len,
                0.08 + r() * 0.14,
                0.9 + r() * 1.1,
                r() * 6.28,
                (r() - 0.5) * 0.75,
                34
            );
            const tip = o.tip || (r() < 0.46 ? 'rose' : r() < 0.65 ? 'leaf' : r() < 0.82 ? 'fan' : 'curl');
            if (tip === 'curl') addCurl(P, r() < 0.5 ? 1 : -1, 0.055 + r() * 0.045);

            const dur = o.dur || (130 + len * 120);
            const layer0 = o.layer0 != null ? o.layer0 : (r() < 0.5 ? 0 : 1);
            const segs = buildWeave(r, layer0);

            const thorns = [];
            const nt = Math.floor((1.8 + r() * 2.5) * len);
            for (let i = 0; i < nt; i++) {
                thorns.push({ u: 0.15 + r() * 0.72, s: r() < 0.5 ? 1 : -1 });
            }

            const w = 0.8 + r() * 0.5;
            E.push({ t: 'stem', id: nid(), pts: P, segs, thorns, w, d0: o.d0, dur });

            // Side leaves along stem
            const nl = o.depth ? (r() < 0.45 ? 1 : 0) : Math.floor((1.3 + r() * 1.4) * len);
            for (let i = 0; i < nl; i++) {
                const u = 0.22 + r() * 0.58;
                const [q, a] = atPt(P, u);
                const sd = r() < 0.5 ? 1 : -1;
                E.push({
                    t: 'leaf',
                    id: nid(),
                    x: q[0],
                    y: q[1],
                    a: a + sd * (0.75 + r() * 0.45),
                    L: 0.2 + r() * 0.18,
                    bend: sd * (0.35 + r() * 0.55),
                    layer: layerAt(segs, u),
                    d0: o.d0 + dur * u
                });
            }

            const [tp, ta] = atPt(P, 1);
            const td = o.d0 + dur * 0.55;
            const tl = layerAt(segs, 1);

            if (tip === 'rose') {
                const R = (0.24 + r() * 0.13) * (o.depth ? 0.78 : 1);
                const over = tp[1] > -0.78 && tp[1] < 0.05 && Math.abs(tp[0]) < chWidth * 0.5;
                const layer = over ? (r() < 0.28 ? 1 : 0) : (r() < 0.65 ? 1 : tl);
                E.push({
                    t: 'rose',
                    id: nid(),
                    x: tp[0],
                    y: tp[1],
                    R,
                    rot: (r() - 0.5) * 1.0,
                    ph1: r() * 6.28,
                    ph2: r() * 6.28,
                    turns: 1.8 + r() * 1.0,
                    pal: this.pickRosePalette(r, bgHue),
                    layer,
                    d0: td
                });
                if (r() < 0.24) {
                    const oo = ta + (r() < 0.5 ? 1 : -1) * 1.3;
                    E.push({
                        t: 'rose',
                        id: nid(),
                        x: tp[0] + Math.cos(oo) * R * 1.35,
                        y: tp[1] + Math.sin(oo) * R * 1.35,
                        R: R * (0.6 + r() * 0.28),
                        rot: (r() - 0.5) * 1.2,
                        ph1: r() * 6.28,
                        ph2: r() * 6.28,
                        turns: 1.7 + r() * 0.9,
                        pal: this.pickRosePalette(r, bgHue),
                        layer,
                        d0: td + 110
                    });
                }
            } else if (tip === 'fan') {
                const spread = 0.6 + r() * 0.3;
                for (let j = 0; j < 2; j++) {
                    E.push({
                        t: 'leaf',
                        id: nid(),
                        x: tp[0],
                        y: tp[1],
                        a: ta + (j - 0.5) * spread,
                        L: 0.2 + r() * 0.2,
                        bend: (j - 0.5) * 0.8,
                        layer: tl,
                        d0: td + j * 55
                    });
                }
            } else if (tip === 'leaf') {
                E.push({
                    t: 'leaf',
                    id: nid(),
                    x: tp[0],
                    y: tp[1],
                    a: ta + (r() - 0.5) * 0.3,
                    L: 0.16 + r() * 0.16,
                    bend: (r() - 0.5),
                    layer: tl,
                    d0: td
                });
            }

            // Recursive branch off main stem
            if (!o.depth && r() < 0.34) {
                const u = 0.35 + r() * 0.35;
                const [q, a] = atPt(P, u);
                this.growStem(r, E, nid, chWidth, {
                    base: q,
                    dir: a + (r() < 0.5 ? -1 : 1) * (0.7 + r() * 0.4),
                    len: len * (0.38 + r() * 0.22),
                    d0: o.d0 + dur * u,
                    depth: 1,
                    layer0: layerAt(segs, u)
                }, bgHue);
            }
        }

        genLetterGarden(l, bgHue) {
            const r = createRng((l.id * 2654435761) ^ (l.line * 977));
            const E = [];
            let k0 = 0;
            const nid = () => l.id * 100 + (k0++);
            const w = this.measureCharWidth(l.ch);
            const inX = () => (r() - 0.5) * w * 0.7;

            // Upward briar stems growing from letter body
            const nUp = 1 + (r() < 0.55 ? 1 : 0);
            for (let i = 0; i < nUp; i++) {
                this.growStem(r, E, nid, w, {
                    base: [inX(), -r() * 0.35],
                    dir: -Math.PI / 2 + (r() - 0.5) * 0.72,
                    len: 0.55 + r() * 0.52,
                    d0: 30 + i * 110,
                    tip: (l.wi === 0 && i === 0) ? 'rose' : null
                }, bgHue);
            }

            // Downward hanging tendril
            if (r() < 0.48) {
                this.growStem(r, E, nid, w, {
                    base: [inX(), -0.1 - r() * 0.35],
                    dir: Math.PI / 2 + (r() - 0.5) * 0.85,
                    len: 0.36 + r() * 0.36,
                    d0: 140
                }, bgHue);
            }

            // Inter-letter bridge vine weaving across adjacent letters
            if (l.prev && r() < 0.52) {
                const px = -(this.measureCharWidth(l.prev.ch) + w) / 2;
                const a = [inX(), -0.05 - r() * 0.55];
                const b = [px + (r() - 0.5) * 0.24, -0.05 - r() * 0.55];
                const bulge = (r() < 0.55 ? -1 : 1) * (0.38 + r() * 0.42);
                const dx = b[0] - a[0];
                let P = bez(a, [a[0] + dx * 0.15, a[1] + bulge], [b[0] - dx * 0.15, b[1] + bulge * 0.9], b, 34);
                if (r() < 0.42) P = P.slice(0, Math.floor(P.length * (0.7 + r() * 0.22)));
                this.growStem(r, E, nid, w, {
                    pts: P,
                    len: Math.abs(dx) + Math.abs(bulge),
                    d0: 80,
                    tip: r() < 0.45 ? 'rose' : (r() < 0.6 ? 'curl' : 'leaf')
                }, bgHue);
            }

            l.els = E;
        }

        setWord(word, wordKey, wordElapsedMs, wordGapMs, W, H, bgHue, songKey) {
            if (songKey && songKey !== this._lastSongKey) {
                this._lastSongKey = songKey;
                this._wordSteps = 0;
                this._nextShiftWords = this._rollShiftInterval();
                this._themeIndex = this._closestThemeForHue(bgHue);
                this._prevThemeIndex = this._themeIndex;
                this._themeTransitionMs = 0;
                this._themeLockedToAlbum = true;
            } else if (!this._themeLockedToAlbum) {
                this._themeIndex = this._closestThemeForHue(bgHue);
                this._prevThemeIndex = this._themeIndex;
                this._themeLockedToAlbum = true;
            }

            const clean = (word || '').trim() || '♪';
            const chars = Array.from(clean);
            const charInterval = Math.min(44, Math.max(16, Math.min(480, (wordGapMs || 500) * 0.44) / Math.max(1, chars.length)));
            this._wordElapsedMs = Math.max(0, wordElapsedMs || 0);
            this._charInterval = charInterval;
            this._visibleCount = Math.max(1, Math.min(chars.length, Math.floor(this._wordElapsedMs / charInterval) + 1));

            if (wordKey === this.lastLineKey && this.W === W && this.H === H) {
                for (let i = 0; i < this.letters.length; i++) {
                    this.letters[i].typeDelay = i * charInterval;
                }
                return;
            }
            const textChanged = wordKey !== this.lastLineKey;
            if (textChanged && clean !== '♪' && this.lastLineKey !== '') {
                this._wordSteps++;
                if (this._wordSteps >= this._nextShiftWords) {
                    this._advanceTheme();
                    this._wordSteps = 0;
                    this._nextShiftWords = this._rollShiftInterval();
                }
            }
            const activeTheme = GARDEN_THEMES[this._themeIndex] || GARDEN_THEMES[0];
            this.bgHue = activeTheme.hue;
            this.lastLineKey = wordKey;
            this.W = W;
            this.H = H;

            // Single-word bold Type Garden sizing (keeps long words clear of side drawers)
            const maxW = W * 0.66;
            const S0 = Math.min(H * 0.25, 195);
            const ws = chars.map(ch => this.measureCharWidth(ch));
            const totalUnitW = ws.reduce((a, b) => a + b, 0);
            const S = totalUnitW > 0 ? Math.min(S0, maxW / totalUnitW) : S0;
            this.S = S;

            const built = [];
            let prevNonSpace = null;
            let x = W / 2 - (totalUnitW * S) / 2;
            const y = H / 2 + 0.32 * S;
            chars.forEach((ch, i) => {
                const w = ws[i] * S;
                const l = {
                    ch,
                    id: i + 1,
                    wi: i,
                    prev: prevNonSpace,
                    els: [],
                    x: x + w / 2,
                    y,
                    tw: w,
                    line: 0,
                    typeDelay: i * charInterval
                };
                built.push(l);
                prevNonSpace = l;
                x += w;
            });

            if (textChanged || this.letters.length !== built.length) {
                for (const l of built) {
                    if (l.ch !== ' ') this.genLetterGarden(l, this.bgHue);
                }
                this.letters = built;
            } else {
                for (let i = 0; i < built.length; i++) {
                    this.letters[i].x = built[i].x;
                    this.letters[i].y = built[i].y;
                    this.letters[i].tw = built[i].tw;
                    this.letters[i].typeDelay = built[i].typeDelay;
                }
            }
        }

        drawRose(ctx, cx, cy, R, rot, e, age, pal, peak) {
            const cr = Math.cos(rot), sr = Math.sin(rot);
            const scalePulse = 1 + peak * 0.14;
            const RR = R * scalePulse;
            const T = (x, y) => [cx + (x * cr - y * sr), cy + (x * sr + y * cr)];

            // Type Garden 6-petal layout
            const P = [
                [0, -0.36, 0.56, 0.54, 0, 0],
                [-0.5, -0.06, 0.6, 0.6, -0.35, 0],
                [0.52, -0.06, 0.6, 0.6, 0.35, 0],
                [-0.42, 0.3, 0.62, 0.48, 0.2, 1],
                [0.47, 0.3, 0.62, 0.48, -0.2, 1],
                [0.05, 0.42, 0.56, 0.38, 0, 0]
            ];
            const ax0 = 0, ay0 = 0.5;
            const lw = Math.max(0.9, RR * 0.05);
            const st = 26;

            P.forEach((q, i) => {
                const s = spr((age - i * st) / 360, 8, 14);
                if (s <= 0.002) return;
                const open = (1 - Math.min(1, s)) * (q[0] < 0 ? 0.5 : -0.5);
                const ang = q[4] + open;
                const ca = Math.cos(ang), sa = Math.sin(ang);
                const pt = th => {
                    const rr = 1 + 0.08 * Math.sin(3 * th + e.ph1 + i) + 0.04 * Math.sin(5 * th + e.ph2);
                    const lx = Math.cos(th) * q[2] * rr;
                    const ly = Math.sin(th) * q[3] * rr;
                    const px = q[0] + lx * ca - ly * sa;
                    const py = q[1] + lx * sa + ly * ca;
                    return T((ax0 + (px - ax0) * s) * RR, (ay0 + (py - ay0) * s) * RR);
                };
                const pts = [];
                for (let k = 0; k < 24; k++) pts.push(pt(k / 24 * Math.PI * 2));
                fillPoly(ctx, pts, pal.fill);

                if (q[5] && RR >= 11 && s > 0.4) {
                    const arc = [];
                    for (let k = 0; k <= 14; k++) arc.push(pt(Math.PI * (1.18 + 0.64 * k / 14)));
                    strokeRange(ctx, arc, 0, Math.min(1, (s - 0.4) / 0.5), pal.line, lw * 0.85);
                }
            });

            // Signature inner spiral swirl & lower petal contour
            const fr = eo((age - P.length * st - 60) / 500);
            if (fr > 0 && RR > 3) {
                const sp = [], scl = [];
                const turns = RR < 18 ? Math.min(e.turns, 1.3) : RR < 30 ? e.turns * 0.8 : e.turns;
                for (let i = 0; i <= 60; i++) {
                    const u = i / 60;
                    const th = e.ph1 + u * turns * Math.PI * 2;
                    const rr = RR * (0.08 + 0.57 * u);
                    sp.push(T(Math.cos(th) * rr * 1.05, Math.sin(th) * rr * 0.72 - 0.12 * RR));
                }
                strokeRange(ctx, sp, 0, fr, pal.line, lw);
                if (RR >= 13) {
                    for (let i = 0; i <= 30; i++) {
                        const u = i / 30;
                        scl.push(T((-0.72 + 1.5 * u) * RR, 0.36 * RR + 0.16 * RR * Math.abs(Math.sin(u * Math.PI * 3))));
                    }
                    strokeRange(ctx, scl, 0, fr, pal.line, lw);
                }
            }
        }

        drawLeaf(ctx, bx, by, a, L, bend, stemCol, veinCol) {
            if (L < 0.8) return;
            const ca = Math.cos(a), sa = Math.sin(a), px = -sa, py = ca;
            const ax = u => {
                const b = Math.sin(Math.PI * u) * bend * 0.15 * L;
                return [bx + ca * u * L + px * b, by + sa * u * L + py * b];
            };
            const hw = u => L * 0.19 * Math.sin(Math.PI * Math.pow(u, 0.8));
            const N = 10, s1 = [], s2 = [];
            for (let i = 0; i <= N; i++) {
                const u = i / N, c = ax(u), w = hw(u);
                s1.push([c[0] + px * w, c[1] + py * w]);
                s2.push([c[0] - px * w, c[1] - py * w]);
            }
            const tip = ax(1), base = ax(0);
            fillPoly(ctx, [base, ...s1.slice(1, N), tip, tip, ...s2.slice(1, N).reverse(), base], stemCol);
            if (L > 6) {
                const v = [];
                for (let i = 0; i <= 7; i++) v.push(ax(0.08 + 0.72 * i / 7));
                strokePoly(ctx, v, veinCol, Math.max(0.8, L * 0.032));
            }
        }

        render(W, H, dpr, palette, peak, now) {
            const ctx = this.ctx;
            const S = this.S;

            // Smoothly interpolate across rotating Type Garden colorways (shifted every 5-10 words)
            const prevTheme = GARDEN_THEMES[this._prevThemeIndex] || GARDEN_THEMES[0];
            const curTheme = GARDEN_THEMES[this._themeIndex] || GARDEN_THEMES[0];
            const rawT = this._themeTransitionMs ? Math.min(1, (performance.now() - this._themeTransitionMs) / 360) : 1;
            const tr = eo(rawT);

            const bgLift = (relLum(curTheme.bg) > 0.55 ? -peak * 8 : peak * 10);
            const bgRgb = lerpRgb(prevTheme.bg, curTheme.bg, tr, bgLift);
            const textRgb = lerpRgb(prevTheme.text, curTheme.text, tr, 0);
            const stemRgb = lerpRgb(prevTheme.stem, curTheme.stem, tr, 0);

            const bgCol = rgbCss(bgRgb);
            const textCol = rgbCss(textRgb);
            const hudMutedCol = rgbCss(textRgb, 0.72);
            const stemCol = rgbCss(stemRgb);
            const barAccentCol = rgbCss(lerpRgb(prevTheme.bar, curTheme.bar, tr, 0));
            const veinCol = bgCol;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = bgCol;
            ctx.fillRect(0, 0, W, H);

            const wordElapsed = this._wordElapsedMs || 0;
            const visibleCount = Math.max(1, Math.min(this.letters.length, this._visibleCount || this.letters.length));
            const boilFrame = Math.floor(now / 190);
            const boilAmp = Math.max(0.5, S * 0.008);
            const swayX = Math.sin(now * 0.0024) * (1.2 + peak * 8.0);

            const drawGardenLayer = (layer) => {
                for (let li = 0; li < visibleCount; li++) {
                    const l = this.letters[li];
                    if (!l || l.ch === ' ' || !l.els) continue;
                    const age = Math.max(0, wordElapsed - (l.typeDelay || 0)) + 140;

                    for (const e of l.els) {
                        const j = jit(e.id, boilFrame, boilAmp);
                        if (e.t === 'stem') {
                            const fr = eo((age - e.d0) / e.dur);
                            if (fr <= 0) continue;
                            const P = e.pts.map(p => [
                                l.x + p[0] * S + j[0] + swayX * Math.max(0, -p[1]),
                                l.y + p[1] * S + j[1]
                            ]);
                            for (const sg of e.segs) {
                                if (sg.layer !== layer) continue;
                                const b = Math.min(sg.u1, fr);
                                if (b <= sg.u0) continue;
                                strokeRange(ctx, P, sg.u0, b, stemCol, Math.max(1.5, S * 0.024 * e.w));
                            }
                            for (const th of e.thorns) {
                                if (fr > th.u && layerAt(e.segs, th.u) === layer) {
                                    const [pt, ang] = atPt(P, th.u);
                                    const d = ang + th.s * 2.3;
                                    const L = S * 0.048;
                                    strokePoly(ctx, [pt, [pt[0] + Math.cos(d) * L, pt[1] + Math.sin(d) * L]], stemCol, Math.max(1.2, S * 0.022));
                                }
                            }
                        } else if (e.layer === layer) {
                            if (e.t === 'leaf') {
                                const sc = spr((age - e.d0) / 650, 7, 15);
                                if (sc <= 0) continue;
                                const px = l.x + e.x * S + j[0] + swayX * Math.max(0, -e.y);
                                const py = l.y + e.y * S + j[1];
                                this.drawLeaf(ctx, px, py, e.a + j[2], e.L * S * sc, e.bend, stemCol, veinCol);
                            } else if (e.t === 'rose') {
                                const a = age - e.d0;
                                if (a < 0) continue;
                                const px = l.x + e.x * S + j[0] + swayX * Math.max(0, -e.y);
                                const py = l.y + e.y * S + j[1];
                                this.drawRose(ctx, px, py, e.R * S, e.rot + j[2], e, a, e.pal, peak);
                            }
                        }
                    }
                }
            };

            // 1. Stems, leaves & roses behind the typed letters
            drawGardenLayer(0);

            // 2. Typed single-word serif letters + Type Garden blinking caret
            ctx.font = `700 ${S}px ${FONT_STACK}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = textCol;
            for (let li = 0; li < visibleCount; li++) {
                const l = this.letters[li];
                if (l && l.ch !== ' ') ctx.fillText(l.ch, l.x, l.y);
            }

            const lastTyped = this.letters[visibleCount - 1];
            const typingNow = visibleCount < this.letters.length;
            const caretVisible = typingNow || (Math.floor(now / 420) % 2 === 0);
            if (lastTyped && caretVisible) {
                const cw = Math.max(2.5, S * 0.028);
                const ch = 0.78 * S;
                const cx = lastTyped.x + lastTyped.tw * 0.5 + 0.05 * S;
                const cy = lastTyped.y - 0.71 * S;
                ctx.fillStyle = textCol;
                ctx.fillRect(cx, cy, cw, ch);
            }

            // 3. Stems, thorns, leaves & multi-colored roses weaving in front of the letters
            drawGardenLayer(1);

            return { bgCol, textCol, hudMutedCol, stemCol, barAccentCol, themeName: curTheme.name };
        }
    }

    global.TypeGardenRenderer = TypeGardenRenderer;
})(window);
