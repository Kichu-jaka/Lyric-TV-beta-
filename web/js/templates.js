(function (global) {
    'use strict';

    function formatTime(ms) {
        const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
        const m = Math.floor(totalSec / 60);
        const s = totalSec % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // Shared lyric renderer supporting 3 reveal modes: 'type' (photo style!), 'karaoke', 'fade'
    function renderLyricHtml(lyricState, revealMode, cursorChar) {
        if (!lyricState || (!lyricState.activeText && !lyricState.nextText)) {
            return '<span class="lyric-idle">WAITING FOR SIGNAL...</span>';
        }
        if (lyricState.isInstrumental || !lyricState.activeText) {
            return '<span class="lyric-instrumental">&#9834; &bull; &#9834;</span>';
        }
        const full = lyricState.activeText;
        if (revealMode === 'fade') {
            return `<span class="lyric-full">${escapeHtml(full)}</span>`;
        }
        if (revealMode === 'karaoke') {
            const rawCount = (lyricState.karaokeCharCount !== undefined) ? lyricState.karaokeCharCount : lyricState.charCount;
            const count = Math.max(0, Math.min(full.length, rawCount));
            const lit = escapeHtml(full.slice(0, count));
            const dim = escapeHtml(full.slice(count));
            return `<span class="lyric-lit">${lit}</span><span class="lyric-dim">${dim}</span>`;
        }
        // Default: 'type' (VCR character-by-character reveal like "Prey on me / wh" in the reference photo)
        const shown = escapeHtml(lyricState.revealedText || '');
        const cursor = (lyricState.lineProgress < 0.99 && cursorChar)
            ? `<span class="lyric-cursor">${cursorChar}</span>`
            : '';
        return `<span class="lyric-typed">${shown}</span>${cursor}`;
    }

    function updateBarList(bars, spectrum, count, scaleFn) {
        if (!bars || !bars.length) return;
        for (let i = 0; i < bars.length; i++) {
            const srcIdx = Math.min(spectrum.length - 1, Math.floor((i / bars.length) * spectrum.length));
            const val = spectrum[srcIdx] || 0;
            const h = scaleFn ? scaleFn(val, i) : Math.max(8, Math.round(val * 100));
            bars[i].style.height = h + '%';
        }
    }

    // --- Background Canvas Effects (dust motes, starfield) ---
    const particles = Array.from({ length: 55 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.6 + Math.random() * 1.8,
        vx: (Math.random() - 0.5) * 0.00022,
        vy: -0.00015 - Math.random() * 0.00035,
        a: 0.12 + Math.random() * 0.45
    }));

    function drawDustMotes(ctx, w, h, tint, peak) {
        ctx.clearRect(0, 0, w, h);
        const boost = 1 + peak * 1.6;
        for (const p of particles) {
            p.x = (p.x + p.vx + 1) % 1;
            p.y = (p.y + p.vy + 1) % 1;
            ctx.fillStyle = `rgba(${tint}, ${Math.min(0.85, p.a * boost)})`;
            ctx.beginPath();
            ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    const bgStars = Array.from({ length: 150 }, (_, i) => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.7 + Math.random() * 1.8,
        phase: Math.random() * Math.PI * 2,
        speed: 0.001 + Math.random() * 0.0025,
        hue: i % 5 === 0 ? '185, 225, 255' : (i % 7 === 0 ? '255, 230, 180' : '235, 240, 255')
    }));

    function drawStarfield(ctx, w, h, peak, now) {
        ctx.clearRect(0, 0, w, h);
        // Subtle cosmic nebula clouds
        const n1 = ctx.createRadialGradient(w * 0.28, h * 0.32, 10, w * 0.28, h * 0.32, w * 0.42);
        n1.addColorStop(0, `rgba(56, 102, 225, ${0.14 + peak * 0.08})`);
        n1.addColorStop(1, 'rgba(10, 14, 40, 0)');
        ctx.fillStyle = n1;
        ctx.fillRect(0, 0, w, h);

        const n2 = ctx.createRadialGradient(w * 0.74, h * 0.65, 10, w * 0.74, h * 0.65, w * 0.38);
        n2.addColorStop(0, `rgba(139, 92, 246, ${0.12 + peak * 0.08})`);
        n2.addColorStop(1, 'rgba(10, 14, 40, 0)');
        ctx.fillStyle = n2;
        ctx.fillRect(0, 0, w, h);

        for (const s of bgStars) {
            const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * s.speed + s.phase));
            ctx.fillStyle = `rgba(${s.hue}, ${Math.min(0.95, tw * (0.75 + peak * 0.45))})`;
            ctx.beginPath();
            ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    const CONST_SLOTS = [
        [240, 175], [470, 125], [730, 165], [645, 295], [355, 275],
        [220, 360], [510, 355], [760, 270], [570, 195], [340, 140]
    ];

    function getStarCoord(index) {
        const idx = Math.max(0, index);
        const base = CONST_SLOTS[idx % CONST_SLOTS.length];
        const cycle = Math.floor(idx / CONST_SLOTS.length);
        const jx = Math.sin(idx * 2.17 + cycle * 1.3) * 26;
        const jy = Math.cos(idx * 1.83 + cycle * 0.9) * 20;
        return {
            x: Math.round(base[0] + jx),
            y: Math.round(base[1] + jy)
        };
    }

    // --- 4 Handcrafted Templates ---
    const TEMPLATES = [
        {
            id: 'crt-vcr',
            name: 'Midnight CRT',
            shortName: 'CRT TV',
            hotkey: '1',
            accent: '#5ce1ff',
            description: 'Vintage CRT television on a dark studio desk with blue VCR OSD & coral HUD',
            build(root) {
                root.innerHTML = `
                <div class="tpl-crt-scene">
                    <div class="crt-studio-gear-left"></div>
                    <svg class="crt-cables-svg" viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true">
                        <path d="M 185 260 C 90 255, 45 305, 125 365 C 185 405, 85 410, 10 385" fill="none" stroke="#181b22" stroke-width="6"/>
                        <path d="M 190 250 C 110 220, 25 260, 40 340 C 52 400, 170 405, 145 350" fill="none" stroke="#3a1920" stroke-width="2.6" opacity="0.8"/>
                        <path d="M 192 268 C 75 270, 5 340, 80 398" fill="none" stroke="#0d0f13" stroke-width="5"/>
                    </svg>

                    <div class="crt-tv-cabinet">
                        <div class="crt-tv-bezel">
                            <div class="crt-screen-cavity">
                                <div class="crt-screen-glass">
                                    <div class="crt-phosphor-grid"></div>
                                    <div class="crt-scanlines"></div>
                                    <div class="crt-osd-top">
                                        <span class="crt-osd-play" data-role="osd">PLAY &#9654;&#9654;</span>
                                        <span class="crt-osd-ch" data-role="sync-badge"></span>
                                    </div>
                                    <div class="crt-lyric-stage">
                                        <div class="crt-lyric-text" data-role="lyric"></div>
                                    </div>
                                    <div class="crt-glass-glare"></div>
                                </div>
                            </div>
                        </div>
                        <div class="crt-control-panel">
                            <div class="crt-dial-well">
                                <div class="crt-dial" data-role="dial1"><div class="crt-dial-notch"></div></div>
                            </div>
                            <div class="crt-dial-well">
                                <div class="crt-dial crt-dial-lower" data-role="dial2"><div class="crt-dial-notch"></div></div>
                            </div>
                            <div class="crt-speaker-grille"></div>
                        </div>
                    </div>

                    <div class="crt-hud-left">
                        <span class="crt-time" data-role="time">00:00</span>
                        <span class="crt-dots">...........</span>
                        <div class="crt-bars" data-role="bars">
                            ${'<span></span>'.repeat(12)}
                        </div>
                    </div>
                    <div class="crt-hud-right">
                        <div class="crt-meta-artist" data-role="artist">Author Name</div>
                        <div class="crt-meta-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                this._els = {
                    osd: root.querySelector('[data-role="osd"]'),
                    syncBadge: root.querySelector('[data-role="sync-badge"]'),
                    lyric: root.querySelector('[data-role="lyric"]'),
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span')),
                    dial1: root.querySelector('[data-role="dial1"]')
                };
            },
            update(ctx) {
                drawDustMotes(ctx.bgCtx, ctx.bgCanvas.width, ctx.bgCanvas.height, '190, 220, 255', ctx.peak);
                const e = this._els;
                e.osd.innerHTML = ctx.playing ? 'PLAY &#9654;&#9654;' : 'PAUSE &#10074;&#10074;';
                e.syncBadge.textContent = ctx.isUnsynced ? 'AUTO' : '';
                e.lyric.innerHTML = renderLyricHtml(ctx.lyricState, ctx.revealMode, '');
                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 12, (v) => Math.max(10, Math.round(v * 100)));
                e.dial1.style.transform = `rotate(${-35 + Math.round(ctx.peak * 22)}deg)`;
            }
        },

        {
            id: 'constellation',
            name: 'Starlight Constellation',
            shortName: 'Constellation',
            hotkey: '2',
            accent: '#a5b4fc',
            description: 'Cosmic star map where lyrics hop from star to star along glowing constellation lines',
            build(root) {
                root.innerHTML = `
                <div class="tpl-const-scene">
                    <svg class="const-svg" viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                        <defs>
                            <radialGradient id="constStarGlow">
                                <stop offset="0%" stop-color="#ffffff" stop-opacity="1"/>
                                <stop offset="35%" stop-color="#93c5fd" stop-opacity="0.7"/>
                                <stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>
                            </radialGradient>
                            <linearGradient id="constBeamGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                                <stop offset="0%" stop-color="#60a5fa" stop-opacity="0.2"/>
                                <stop offset="50%" stop-color="#e0f2fe" stop-opacity="0.95"/>
                                <stop offset="100%" stop-color="#fde68a" stop-opacity="1"/>
                            </linearGradient>
                        </defs>
                        <g data-role="edges"></g>
                        <g data-role="stars"></g>
                        <circle data-role="comet" r="5" fill="#fef08a" opacity="0" style="filter: drop-shadow(0 0 8px #fde047);"></circle>
                    </svg>

                    <div class="const-lyric-anchor" data-role="anchor">
                        <div class="const-lyric" data-role="lyric"></div>
                    </div>

                    <div class="const-hud-left">
                        <span class="const-time" data-role="time">00:00</span>
                        <div class="const-bars" data-role="bars">${'<span></span>'.repeat(16)}</div>
                    </div>

                    <div class="const-hud-right">
                        <div class="const-artist" data-role="artist">Author Name</div>
                        <div class="const-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                this._els = {
                    edges: root.querySelector('[data-role="edges"]'),
                    stars: root.querySelector('[data-role="stars"]'),
                    comet: root.querySelector('[data-role="comet"]'),
                    anchor: root.querySelector('[data-role="anchor"]'),
                    lyric: root.querySelector('[data-role="lyric"]'),
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span'))
                };
                this._lastIdx = -99;
                this._lastTotalWords = -1;
                this._hopStart = 0;
                this._fromCoord = null;
                this._toCoord = getStarCoord(0);
            },
            update(ctx) {
                const now = Date.now();
                drawStarfield(ctx.bgCtx, ctx.bgCanvas.width, ctx.bgCanvas.height, ctx.peak, now);
                const e = this._els;
                const ls = ctx.lyricState || {};
                const flatWords = ls.flatWords || [];
                const wordIdx = typeof ls.wordIndex === 'number' ? ls.wordIndex : -1;
                const effectiveIdx = wordIdx >= 0 ? wordIdx : 0;

                if (wordIdx !== this._lastIdx || flatWords.length !== this._lastTotalWords) {
                    const prevCoord = this._lastIdx >= 0 ? getStarCoord(this._lastIdx) : getStarCoord(Math.max(0, effectiveIdx - 1));
                    this._fromCoord = prevCoord;
                    this._toCoord = getStarCoord(effectiveIdx);
                    this._hopStart = performance.now();
                    this._lastIdx = wordIdx;
                    this._lastTotalWords = flatWords.length;

                    // Sliding constellation window of single-word stars [effectiveIdx - 3 .. effectiveIdx + 3]
                    const minI = Math.max(0, effectiveIdx - 3);
                    const maxI = flatWords.length > 0
                        ? Math.min(flatWords.length - 1, effectiveIdx + 3)
                        : effectiveIdx + 3;
                    let edgeHtml = '';
                    let starHtml = '';

                    for (let i = minI; i < maxI; i++) {
                        const p1 = getStarCoord(i);
                        const p2 = getStarCoord(i + 1);
                        const isActiveEdge = (wordIdx >= 0 && i + 1 === wordIdx);
                        const isPast = (wordIdx >= 0 && i + 1 < wordIdx);
                        const cls = isActiveEdge ? 'const-edge active' : (isPast ? 'const-edge past' : 'const-edge future');
                        edgeHtml += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" class="${cls}" />`;
                    }

                    for (let i = minI; i <= maxI; i++) {
                        const p = getStarCoord(i);
                        const isCur = (wordIdx >= 0 && i === wordIdx);
                        const isNext = (i === wordIdx + 1);
                        const isPast = (wordIdx >= 0 && i < wordIdx);
                        const wText = flatWords[i] ? escapeHtml(flatWords[i].word) : '';
                        const labelDx = p.x > 540 ? -12 : 12;
                        const labelAnchor = p.x > 540 ? 'end' : 'start';

                        if (isCur) {
                            starHtml += `
                                <g class="const-node current" transform="translate(${p.x},${p.y})">
                                    <circle r="34" fill="url(#constStarGlow)" opacity="0.9"></circle>
                                    <circle r="15" class="const-pulse-ring"></circle>
                                    <path d="M0,-12 L2.6,-2.6 L12,0 L2.6,2.6 L0,12 L-2.6,2.6 L-12,0 L-2.6,-2.6 Z" fill="#ffffff"></path>
                                </g>`;
                        } else if (isNext) {
                            starHtml += `
                                <g class="const-node next" transform="translate(${p.x},${p.y})">
                                    <circle r="13" fill="url(#constStarGlow)" opacity="0.42"></circle>
                                    <circle r="4.2" fill="#e0e7ff"></circle>
                                    ${wText ? `<text x="${labelDx}" y="4" text-anchor="${labelAnchor}" class="const-svg-word next">${wText}</text>` : ''}
                                </g>`;
                        } else {
                            starHtml += `
                                <g class="const-node ${isPast ? 'past' : 'future'}" transform="translate(${p.x},${p.y})">
                                    <circle r="${isPast ? 3.2 : 2.5}" fill="${isPast ? '#93c5fd' : '#6366f1'}" opacity="${isPast ? 0.72 : 0.45}"></circle>
                                    ${wText ? `<text x="${labelDx}" y="4" text-anchor="${labelAnchor}" class="const-svg-word ${isPast ? 'past' : 'future'}">${wText}</text>` : ''}
                                </g>`;
                        }
                    }

                    e.edges.innerHTML = edgeHtml;
                    e.stars.innerHTML = starHtml;

                    // Anchor single-word text directly beside the active star
                    const cur = this._toCoord;
                    e.anchor.style.left = (cur.x / 10).toFixed(2) + '%';
                    e.anchor.style.top = (cur.y / 5.6).toFixed(2) + '%';
                    e.anchor.classList.toggle('flip-left', cur.x > 540);
                    e.anchor.classList.toggle('flip-up', cur.y > 300);

                    const activeWord = (wordIdx >= 0 && flatWords[wordIdx]) ? flatWords[wordIdx].word : '♪';
                    e.lyric.textContent = activeWord;
                    e.lyric.classList.remove('word-pop');
                    void e.lyric.offsetWidth;
                    e.lyric.classList.add('word-pop');
                }

                // Animate fast shooting-star comet along the constellation edge (~300ms per word hop)
                const hopT = Math.min(1, (performance.now() - this._hopStart) / 300);
                if (hopT < 1 && this._fromCoord && this._toCoord) {
                    const ease = 1 - Math.pow(1 - hopT, 3);
                    const cx = this._fromCoord.x + (this._toCoord.x - this._fromCoord.x) * ease;
                    const cy = this._fromCoord.y + (this._toCoord.y - this._fromCoord.y) * ease;
                    e.comet.setAttribute('cx', cx.toFixed(1));
                    e.comet.setAttribute('cy', cy.toFixed(1));
                    e.comet.setAttribute('opacity', String((1 - hopT * 0.6).toFixed(2)));
                } else {
                    e.comet.setAttribute('opacity', '0');
                }

                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 16, v => Math.max(10, Math.round(v * 100)));
            }
        },

        {
            id: 'rose-briar',
            name: 'Briar & Rose',
            shortName: 'Briar Rose',
            hotkey: '3',
            accent: '#fb7185',
            description: 'Type Garden botanical engine on a solid album-toned backdrop with weaving stems & multi-colored roses',
            build(root) {
                root.innerHTML = `
                <div class="tpl-rose-scene" data-role="scene">
                    <canvas class="rose-botanical-canvas" data-role="canvas"></canvas>
                    <div class="rose-next-float" data-role="next"></div>
                    <div class="rose-hud-left">
                        <span class="rose-time" data-role="time">00:00</span>
                        <div class="rose-bars" data-role="bars">${'<span></span>'.repeat(16)}</div>
                    </div>
                    <div class="rose-hud-right">
                        <div class="rose-artist" data-role="artist">Author Name</div>
                        <div class="rose-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                const canvas = root.querySelector('[data-role="canvas"]');
                this._garden = new window.TypeGardenRenderer(canvas);
                this._els = {
                    scene: root.querySelector('[data-role="scene"]'),
                    canvas,
                    next: root.querySelector('[data-role="next"]'),
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span'))
                };
            },
            update(ctx) {
                ctx.bgCtx.clearRect(0, 0, ctx.bgCanvas.width, ctx.bgCanvas.height);
                const e = this._els;
                const dpr = Math.min(1.5, window.devicePixelRatio || 1);
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const cw = Math.floor(vw * dpr);
                const ch = Math.floor(vh * dpr);
                if (e.canvas.width !== cw || e.canvas.height !== ch) {
                    e.canvas.width = cw;
                    e.canvas.height = ch;
                }

                // Compute album hue for solid backdrop
                const c1 = (ctx.palette && ctx.palette.c1) ? ctx.palette.c1 : [255, 20, 0];
                const r = c1[0] / 255, g = c1[1] / 255, b = c1[2] / 255;
                const max = Math.max(r, g, b), min = Math.min(r, g, b);
                let bgHue = 355;
                if (max !== min) {
                    const d = max - min;
                    if (max === r) bgHue = ((g - b) / d + (g < b ? 6 : 0)) * 60;
                    else if (max === g) bgHue = ((b - r) / d + 2) * 60;
                    else bgHue = ((r - g) / d + 4) * 60;
                }

                const ls = ctx.lyricState || {};
                const wordText = ls.isInstrumental ? '♪' : (ls.activeWord || '♪');
                const wordKey = String(ls.wordIndex) + '|' + wordText;
                const songKey = (ctx.title || '') + '|' + (ctx.artist || '');

                this._garden.setWord(wordText, wordKey, ls.wordElapsedMs || 0, ls.wordGapMs || 500, vw, vh, bgHue, songKey);
                const themeColors = this._garden.render(vw, vh, dpr, ctx.palette, ctx.peak, Date.now());
                if (e.scene && themeColors) {
                    e.scene.style.setProperty('--rose-bg', themeColors.bgCol);
                    e.scene.style.setProperty('--rose-ink', themeColors.textCol);
                    e.scene.style.setProperty('--rose-muted', themeColors.hudMutedCol);
                    e.scene.style.setProperty('--rose-bar-accent', themeColors.barAccentCol);
                }

                e.next.textContent = '';
                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 16, v => Math.max(10, Math.round(v * 100)));
            }
        },

        {
            id: 'kinetic-pop',
            name: 'Kinetic Pop',
            shortName: 'Kinetic',
            hotkey: '4',
            accent: '#f26d99',
            description: 'Alight-Motion style kinetic typography with evolving colors and mutated choreography on every loop',
            build(root) {
                root.innerHTML = `
                <div class="tpl-kinetic-scene" data-role="scene">
                    <div class="kin-camera" data-role="camera">
                        <div class="kin-shapes" data-role="shapes">
                            <span class="kin-circle c1" data-role="c1"></span>
                            <span class="kin-circle c2" data-role="c2"></span>
                            <span class="kin-circle c3 outline" data-role="c3"></span>
                            <span class="kin-rule r1" data-role="r1"></span>
                            <span class="kin-rule r2" data-role="r2"></span>
                        </div>

                        <div class="kin-echo-word" data-role="echo">Oh!</div>
                        <div class="kin-word-stage">
                            <div class="kin-active-word" data-role="word">no.</div>
                        </div>
                        <div class="kin-sub-phrase" data-role="phrase"></div>
                    </div>

                    <div class="kin-hud-left">
                        <span class="kin-time" data-role="time">00:00</span>
                        <div class="kin-bars" data-role="bars">${'<span></span>'.repeat(16)}</div>
                    </div>
                    <div class="kin-hud-right">
                        <div class="kin-artist" data-role="artist">Author Name</div>
                        <div class="kin-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                this._els = {
                    scene: root.querySelector('[data-role="scene"]'),
                    camera: root.querySelector('[data-role="camera"]'),
                    shapes: root.querySelector('[data-role="shapes"]'),
                    c1: root.querySelector('[data-role="c1"]'),
                    c2: root.querySelector('[data-role="c2"]'),
                    c3: root.querySelector('[data-role="c3"]'),
                    r1: root.querySelector('[data-role="r1"]'),
                    r2: root.querySelector('[data-role="r2"]'),
                    echo: root.querySelector('[data-role="echo"]'),
                    word: root.querySelector('[data-role="word"]'),
                    phrase: root.querySelector('[data-role="phrase"]'),
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span'))
                };
                this._lastWordIdx = -99;
                this._lastSongTitle = '';
                this._prevWordText = '';
                this._stepCount = 0;
                this._loopGen = 0;
                this._palettes = [
                    { bg: '#F6EAD2', sec: '#D5D262', acc: '#F26D99', ink: '#3B2E2A' }, // Cream / Chartreuse / Bubblegum
                    { bg: '#FFF0B8', sec: '#FF7A3D', acc: '#5B6CFF', ink: '#1E1B2E' }, // Butter / Tangerine / Periwinkle
                    { bg: '#E3F7ED', sec: '#E6B800', acc: '#FF4757', ink: '#122A22' }, // Mint / Mustard / Coral
                    { bg: '#EFE6FF', sec: '#B8E635', acc: '#E83E8C', ink: '#1E122B' }, // Lavender / Lime / Magenta
                    { bg: '#1D1816', sec: '#D5D262', acc: '#F26D99', ink: '#F6EAD2' }, // Espresso / Chartreuse / Pink
                    { bg: '#E2F2FF', sec: '#FFD43B', acc: '#FF3B1F', ink: '#102132' }  // Sky / Canary / Tomato
                ];
                this._moves = ['whip-right', 'drop-tilt', 'elastic-pop', 'slide-up-skew', 'swing-left', 'zoom-twist'];
            },
            update(ctx) {
                ctx.bgCtx.clearRect(0, 0, ctx.bgCanvas.width, ctx.bgCanvas.height);
                const e = this._els;
                const ls = ctx.lyricState || {};
                const wIdx = typeof ls.wordIndex === 'number' ? ls.wordIndex : -1;
                const activeWord = ls.isInstrumental ? '♪' : (ls.activeWord || '♪');

                if (ctx.title !== this._lastSongTitle) {
                    this._lastSongTitle = ctx.title || '';
                    this._prevWordText = '';
                    this._lastWordIdx = -99;
                }

                if (wIdx !== this._lastWordIdx) {
                    const prev = (this._lastWordIdx >= 0 && wIdx >= 0) ? this._prevWordText : '';
                    this._lastWordIdx = wIdx;
                    this._prevWordText = activeWord;

                    const moveIdx = this._stepCount % this._moves.length;
                    if (this._stepCount > 0 && moveIdx === 0) {
                        // Animation loop wrapped: mutate choreography & shift palette so it feels fresh!
                        this._loopGen++;
                    }
                    const pal = this._palettes[this._loopGen % this._palettes.length];
                    const hueShift = ((this._loopGen * 13) % 36) - 18;
                    const flip = (this._loopGen % 2 === 0) ? 1 : -1;
                    const tilt = (((this._loopGen * 3) + (this._stepCount * 2)) % 9 - 4) * flip;
                    const layoutMode = this._loopGen % 4;

                    e.scene.style.setProperty('--kin-bg', pal.bg);
                    e.scene.style.setProperty('--kin-sec', pal.sec);
                    e.scene.style.setProperty('--kin-acc', pal.acc);
                    e.scene.style.setProperty('--kin-ink', pal.ink);
                    e.scene.style.setProperty('--kin-flip', String(flip));
                    e.scene.style.setProperty('--kin-tilt', tilt + 'deg');
                    e.scene.style.filter = `hue-rotate(${hueShift}deg)`;

                    e.shapes.dataset.layout = String(layoutMode);

                    e.echo.textContent = prev || activeWord;
                    e.word.textContent = activeWord;
                    e.phrase.textContent = ls.activeText || '';

                    // Retrigger kinetic animation class (mutated by --kin-flip & --kin-tilt)
                    const moveCls = 'move-' + this._moves[moveIdx];
                    e.word.className = 'kin-active-word';
                    e.echo.className = 'kin-echo-word';
                    e.shapes.className = 'kin-shapes';
                    void e.word.offsetWidth;
                    e.word.classList.add(moveCls);
                    e.echo.classList.add('echo-kick');
                    e.shapes.classList.add('shapes-kick');

                    this._stepCount++;
                }

                // Subtle music-reactive Alight Motion camera breathe + bounce
                const camScale = 1 + ctx.peak * 0.035;
                const camTilt = Math.sin(Date.now() * 0.0022) * (0.6 + ctx.peak * 1.4);
                e.camera.style.transform = `scale(${camScale.toFixed(4)}) rotate(${camTilt.toFixed(2)}deg)`;

                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 16, v => Math.max(10, Math.round(v * 100)));
            }
        },

        {
            id: 'fisheye-3d',
            name: 'Fisheye 3D',
            shortName: 'Fisheye 3D',
            hotkey: '5',
            accent: '#38bdf8',
            description: '3D X/Y/Z optical camera pulling back through curved wide-angle fisheye distortion as lyrics zoom out',
            build(root) {
                if (this._renderer) {
                    this._renderer.destroy();
                    this._renderer = null;
                }
                root.innerHTML = `
                <div class="tpl-fisheye-scene" data-role="scene">
                    <canvas class="fisheye-canvas" data-role="canvas"></canvas>
                    <div class="fisheye-hud-left">
                        <span class="fisheye-time" data-role="time">00:00</span>
                        <div class="fisheye-bars" data-role="bars">${'<span></span>'.repeat(16)}</div>
                    </div>
                    <div class="fisheye-hud-right">
                        <div class="fisheye-artist" data-role="artist">Author Name</div>
                        <div class="fisheye-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                const canvas = root.querySelector('[data-role="canvas"]');
                this._renderer = new window.Fisheye3DRenderer(canvas);
                this._els = {
                    scene: root.querySelector('[data-role="scene"]'),
                    canvas,
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span'))
                };
            },
            update(ctx) {
                ctx.bgCtx.clearRect(0, 0, ctx.bgCanvas.width, ctx.bgCanvas.height);
                const e = this._els;
                const dpr = Math.min(1.75, window.devicePixelRatio || 1);
                const vw = window.innerWidth;
                const vh = window.innerHeight;

                this._renderer.render(vw, vh, dpr, ctx);

                const c1 = (ctx.palette && ctx.palette.c1) ? ctx.palette.c1 : [56, 189, 248];
                if (e.scene) {
                    e.scene.style.setProperty('--fish-accent', `rgb(${c1[0]}, ${c1[1]}, ${c1[2]})`);
                }

                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 16, v => Math.max(10, Math.round(v * 100)));
            },
            destroy() {
                if (this._renderer) {
                    this._renderer.destroy();
                    this._renderer = null;
                }
            }
        },

        {
            id: 'newsprint-cut',
            name: 'Newsprint Match-Cut',
            shortName: 'Newsprint',
            hotkey: '6',
            accent: '#f7ee4c',
            description: 'Macro newsprint match-cut montage with tilt-shift lens blur and 1-word yellow highlighter lyrics',
            build(root) {
                root.innerHTML = `
                <div class="tpl-newsprint-scene" data-role="scene">
                    <div class="np-paper-lighting"></div>
                    <div class="np-camera" data-role="camera">
                        <div class="np-stage" data-role="stage">
                            <div class="np-anchor" data-role="anchor">
                                <div class="np-paper" data-role="paper"></div>
                            </div>
                        </div>
                    </div>
                    <div class="np-lens-veil"></div>
                    <div class="np-paper-grain"></div>

                    <div class="np-hud-left">
                        <span class="np-time" data-role="time">00:00</span>
                        <div class="np-bars" data-role="bars">${'<span></span>'.repeat(16)}</div>
                    </div>
                    <div class="np-hud-right">
                        <div class="np-artist" data-role="artist">Author Name</div>
                        <div class="np-title" data-role="title">Song Name</div>
                    </div>
                </div>`;
                this._els = {
                    scene: root.querySelector('[data-role="scene"]'),
                    camera: root.querySelector('[data-role="camera"]'),
                    stage: root.querySelector('[data-role="stage"]'),
                    anchor: root.querySelector('[data-role="anchor"]'),
                    paper: root.querySelector('[data-role="paper"]'),
                    time: root.querySelector('[data-role="time"]'),
                    artist: root.querySelector('[data-role="artist"]'),
                    title: root.querySelector('[data-role="title"]'),
                    bars: Array.from(root.querySelectorAll('[data-role="bars"] span'))
                };
                this._lastWordIdx = -999;
                this._lastSongKey = '';
                this._lastW = 0;
                this._lastH = 0;
                this._cutCount = 0;
                this._curJitterX = 0;
                this._curJitterY = 0;
                this._paperTones = ['#efece0', '#ebe7d8', '#f2efe4', '#e8e3d5'];
                this._layouts = ['column', 'headline', 'column', 'pullquote', 'column', 'edition'];
                this._fillerPool = [
                    'captured something unusual near the corner',
                    'were reviewing it slowly. Another clerk',
                    'been leaving at speed. It seemed clear',
                    'turns out the license had expired back',
                    'in 2019. Witnesses disagreed on almost',
                    'people clapped. Several checked their',
                    'checked their phones. She waited beside',
                    'appeal. The other thing is nobody knew',
                    'appealed. An audit was requested before',
                    'according to records filed late Tuesday',
                    'nobody noticed until after midnight when',
                    'reporters gathered outside the main hall',
                    'along the avenue before first light hit',
                    'sources close to the desk confirmed that',
                    'printed in the early morning column near',
                    'pages turned quietly across the archive'
                ];
                this._columnAnchors = [
                    ['basically', 'everything around the'],
                    ['witnesses heard', 'before walking out'],
                    ['found near', 'at the bottom of'],
                    ['whispered', 'across the crowded room'],
                    ['actually', 'every single time it'],
                    ['remember', 'without saying a word'],
                    ['repeating', 'through the static line'],
                    ['suddenly', 'became the whole story']
                ];
                this._headlineAnchors = [
                    ['Report:', 'was', 'the plan all along', 'Our correspondent stood outside the hall for two hours'],
                    ['“Just', ',” said', 'the witness outside', 'Filed From A Quiet Street Corner • Late Edition'],
                    ['Why', 'changed', 'the evening record', 'From Our Embedded Night-Desk Correspondent'],
                    ['After', 'faded', 'from the front page', 'Notes gathered from the municipal press archive'],
                    ['Inside', 'tonight:', 'what nobody printed', 'Special Report • Metropolitan Morning Press']
                ];
                this._quoteAnchors = [
                    ['“Officials confirmed', 'before the lights', 'went down across', 'the whole avenue.”'],
                    ['“The building has', 'written across', 'the front wall for', 'years without note.”'],
                    ['“Nobody expected', 'to echo through', 'the quiet hall so', 'clearly at midnight.”'],
                    ['“Every witness heard', 'right as the rain', 'started against the', 'tall glass windows.”']
                ];
                this._editionAnchors = [
                    ['VICE CITY VOICE', 'VOL. IV • NO. 19', 'Late desk notes', 'held the key', 'Filed From Embedded Staff'],
                    ['THE DAILY CHRONICLE', 'CITY EDITION', 'Morning column:', 'echoed downtown', 'From Our Evening Bureau'],
                    ['METROPOLITAN PRESS', 'FINAL PRINT', 'Witnesses said', 'came without warning', 'Special Archive Dispatch'],
                    ['LATE EVENING GAZETTE', 'PAGE A4', 'Archive prints', 'remained underlined', 'Compiled By Night Editors']
                ];
            },
            _centerMark() {
                const e = this._els;
                const mark = e.paper.querySelector('[data-role="mark"]');
                if (!mark || !e.stage || !e.anchor) return;
                e.anchor.style.transform = 'translate3d(0px, 0px, 0px)';
                void e.anchor.offsetWidth;
                const sRect = e.stage.getBoundingClientRect();
                const mRect = mark.getBoundingClientRect();
                const dx = (sRect.left + sRect.width * 0.5) - (mRect.left + mRect.width * 0.5) + this._curJitterX;
                const dy = (sRect.top + sRect.height * 0.49) - (mRect.top + mRect.height * 0.5) + this._curJitterY;
                e.anchor.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
            },
            _renderCut(wordText, step) {
                const e = this._els;
                const safeWord = escapeHtml(wordText || '♪');
                const markHtml = `<mark class="np-mark" data-role="mark">${safeWord}</mark>`;
                const layout = this._layouts[step % this._layouts.length];
                const fp = this._fillerPool;
                const f = (offset) => escapeHtml(fp[(step * 3 + offset) % fp.length]);

                const tone = this._paperTones[step % this._paperTones.length];
                e.scene.style.setProperty('--np-paper', tone);
                e.scene.style.backgroundColor = tone;

                // Subtle handheld match-cut positional variance around center focal band
                this._curJitterX = (((step * 17) % 5) - 2) * 8;
                this._curJitterY = (((step * 13) % 3) - 1) * 6;

                let html = '';
                if (layout === 'column') {
                    const pair = this._columnAnchors[step % this._columnAnchors.length];
                    html = `
                    <div class="np-clip-column">
                        <div class="np-line np-blur-4">${f(0)}</div>
                        <div class="np-line np-blur-3">${f(1)}</div>
                        <div class="np-line np-blur-2">${f(2)}</div>
                        <div class="np-line np-blur-1">${f(3)}</div>
                        <div class="np-line np-blur-0">${escapeHtml(pair[0])} ${markHtml} ${escapeHtml(pair[1])}</div>
                        <div class="np-line np-blur-1">${f(4)}</div>
                        <div class="np-line np-blur-2">${f(5)}</div>
                        <div class="np-line np-blur-3">${f(6)}</div>
                        <div class="np-line np-blur-4">${f(7)}</div>
                    </div>`;
                } else if (layout === 'headline') {
                    const h = this._headlineAnchors[step % this._headlineAnchors.length];
                    const rightJoin = /^[,.;:!?…”"]/.test(h[1]) ? '' : ' ';
                    html = `
                    <div class="np-clip-headline">
                        <div class="np-line np-blur-3">${f(0)}</div>
                        <div class="np-line np-blur-2">${f(1)}</div>
                        <div class="np-rule np-blur-1"></div>
                        <div class="np-line is-headline np-blur-0">${escapeHtml(h[0])} ${markHtml}${rightJoin}${escapeHtml(h[1])}</div>
                        <div class="np-line is-headline np-blur-1">${escapeHtml(h[2])}</div>
                        <div class="np-byline np-blur-2">${escapeHtml(h[3])}</div>
                        <div class="np-line np-blur-3">${f(2)}</div>
                        <div class="np-line np-blur-4">${f(3)}</div>
                    </div>`;
                } else if (layout === 'pullquote') {
                    const q = this._quoteAnchors[step % this._quoteAnchors.length];
                    html = `
                    <div class="np-clip-pullquote">
                        <div class="np-line np-blur-3">${f(1)}</div>
                        <div class="np-line is-quote np-blur-2">${escapeHtml(q[0])}</div>
                        <div class="np-rule subtle np-blur-1"></div>
                        <div class="np-line is-quote np-blur-0">${escapeHtml(q[1])} ${markHtml}</div>
                        <div class="np-line is-quote np-blur-1">${escapeHtml(q[2])}</div>
                        <div class="np-line is-quote np-blur-2">${escapeHtml(q[3])}</div>
                        <div class="np-line np-blur-3">${f(4)}</div>
                    </div>`;
                } else {
                    const ed = this._editionAnchors[step % this._editionAnchors.length];
                    html = `
                    <div class="np-clip-edition">
                        <div class="np-line np-blur-3">${f(2)}</div>
                        <div class="np-masthead np-blur-2"><span>${escapeHtml(ed[0])}</span><span>${escapeHtml(ed[1])}</span></div>
                        <div class="np-rule np-blur-1"></div>
                        <div class="np-line is-lead np-blur-0">${escapeHtml(ed[2])} ${markHtml} ${escapeHtml(ed[3])}</div>
                        <div class="np-dateline np-blur-1">${escapeHtml(ed[4])}</div>
                        <div class="np-line np-blur-2">${f(5)}</div>
                        <div class="np-line np-blur-3">${f(6)}</div>
                    </div>`;
                }

                e.paper.classList.remove('np-cut-snap');
                e.paper.innerHTML = html;
                this._centerMark();
                void e.paper.offsetWidth;
                e.paper.classList.add('np-cut-snap');
            },
            update(ctx) {
                ctx.bgCtx.clearRect(0, 0, ctx.bgCanvas.width, ctx.bgCanvas.height);
                const e = this._els;
                const ls = ctx.lyricState || {};
                const wIdx = typeof ls.wordIndex === 'number' ? ls.wordIndex : -1;
                const wordText = ls.isInstrumental ? '♪' : (ls.activeWord || '♪');
                const songKey = (ctx.title || '') + '|' + (ctx.artist || '');
                const vw = window.innerWidth;
                const vh = window.innerHeight;

                if (songKey !== this._lastSongKey) {
                    this._lastSongKey = songKey;
                    this._lastWordIdx = -999;
                }

                if (wIdx !== this._lastWordIdx) {
                    this._lastWordIdx = wIdx;
                    this._renderCut(wordText, this._cutCount);
                    this._cutCount++;
                    this._lastW = vw;
                    this._lastH = vh;
                } else if (vw !== this._lastW || vh !== this._lastH) {
                    this._lastW = vw;
                    this._lastH = vh;
                    this._centerMark();
                }

                // Subtle handheld macro lens micro-drift & beat breathing
                const camScale = 1 + ctx.peak * 0.014;
                const camRot = Math.sin(Date.now() * 0.0014) * (0.28 + ctx.peak * 0.35);
                e.camera.style.transform = `scale(${camScale.toFixed(4)}) rotate(${camRot.toFixed(2)}deg)`;

                e.time.textContent = formatTime(ctx.timeMs);
                e.artist.textContent = ctx.artist || 'Unknown Artist';
                e.title.textContent = ctx.title || 'No Song Playing';
                updateBarList(e.bars, ctx.spectrum, 16, v => Math.max(10, Math.round(v * 100)));
            }
        },

        {
            id: 'fav-mix',
            name: 'Favourite Mix',
            shortName: 'Fav Mix',
            hotkey: '7',
            accent: '#fbbf24',
            isMeta: true,
            description: 'Automatically cycles smoothly through your favourite templates every ~10s aligned to beats and lyric lines',
            build(root) {
                root.innerHTML = `
                <div class="tpl-favmix-scene" data-role="scene">
                    <div class="favmix-stage" data-role="stage"></div>
                    <button type="button" class="favmix-pill" data-role="pill" title="Click to switch to next favourite template now">
                        <span class="favmix-pill-text">
                            <span class="favmix-star">&#9733;</span>
                            <span data-role="label">FAV MIX</span>
                        </span>
                        <span class="favmix-progress-track"><span class="favmix-progress-fill" data-role="progress"></span></span>
                    </button>
                </div>`;
                this._els = {
                    scene: root.querySelector('[data-role="scene"]'),
                    stage: root.querySelector('[data-role="stage"]'),
                    pill: root.querySelector('[data-role="pill"]'),
                    label: root.querySelector('[data-role="label"]'),
                    progress: root.querySelector('[data-role="progress"]')
                };
                this._activeSub = null;
                this._poolKey = '';
                this._poolIdx = 0;
                this._elapsedMs = 0;
                this._lastFramePerf = performance.now();
                this._lastLineIdx = -999;
                this._forceNext = false;
                this._els.pill.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    this._forceNext = true;
                });
            },
            _destroySub(sub) {
                if (!sub) return;
                if (typeof sub.destroy === 'function') {
                    sub.destroy();
                } else if (sub._renderer && typeof sub._renderer.destroy === 'function') {
                    sub._renderer.destroy();
                    sub._renderer = null;
                }
            },
            _mountSub(sub, ctx) {
                const e = this._els;
                if (!e || !e.stage || !sub) return;
                this._destroySub(this._activeSub);
                this._activeSub = sub;
                e.stage.classList.remove('favmix-swap');
                e.stage.innerHTML = '';
                void e.stage.offsetWidth;
                e.stage.classList.add('favmix-swap');
                sub.build(e.stage);
                this._elapsedMs = 0;
                if (typeof ctx.onSubTemplateChange === 'function') {
                    ctx.onSubTemplateChange(sub.id);
                }
            },
            destroy() {
                this._destroySub(this._activeSub);
                this._activeSub = null;
            },
            update(ctx) {
                const e = this._els;
                const now = performance.now();
                const dt = Math.min(100, Math.max(0, now - this._lastFramePerf));
                this._lastFramePerf = now;

                const allTemplates = TEMPLATES.filter(t => !t.isMeta && t.id !== 'fav-mix');
                const rawFavs = Array.isArray(ctx.favoriteIds) ? ctx.favoriteIds : [];
                const favTemplates = rawFavs
                    .filter(id => id !== 'fav-mix')
                    .map(id => allTemplates.find(t => t.id === id))
                    .filter(Boolean);
                const usingAll = favTemplates.length === 0;
                const pool = usingAll ? allTemplates : favTemplates;
                if (pool.length === 0) return;

                const poolKey = (usingAll ? 'all:' : 'fav:') + pool.map(t => t.id).join(',');
                if (poolKey !== this._poolKey) {
                    this._poolKey = poolKey;
                    const existingIdx = this._activeSub ? pool.findIndex(t => t.id === this._activeSub.id) : -1;
                    if (existingIdx >= 0) {
                        this._poolIdx = existingIdx;
                    } else {
                        this._poolIdx = 0;
                        this._mountSub(pool[0], ctx);
                    }
                } else if (!this._activeSub) {
                    this._poolIdx = 0;
                    this._mountSub(pool[0], ctx);
                }

                const ls = ctx.lyricState || {};
                const lineIdx = typeof ls.index === 'number' ? ls.index : -1;
                const lineChanged = lineIdx !== this._lastLineIdx;
                this._lastLineIdx = lineIdx;

                if (ctx.playing) {
                    this._elapsedMs += dt;
                }

                if (pool.length > 1) {
                    const readyWindow = this._elapsedMs >= 9000;
                    const beatReady = this._elapsedMs >= 10000 && (ctx.peak >= 0.42 || ls.isInstrumental);
                    const shouldSwitch = this._forceNext
                        || (readyWindow && lineChanged)
                        || beatReady
                        || this._elapsedMs >= 12500;

                    if (shouldSwitch) {
                        this._forceNext = false;
                        this._poolIdx = (this._poolIdx + 1) % pool.length;
                        this._mountSub(pool[this._poolIdx], ctx);
                    }
                } else {
                    this._forceNext = false;
                    this._elapsedMs = 0;
                }

                if (this._activeSub) {
                    this._activeSub.update(ctx);
                    const suffix = usingAll
                        ? `All (${this._poolIdx + 1}/${pool.length})`
                        : (pool.length > 1 ? `${this._poolIdx + 1}/${pool.length}` : '1 Fav');
                    e.label.textContent = `${this._activeSub.shortName} • ${suffix}`;
                }
                const pct = pool.length > 1 ? Math.min(100, (this._elapsedMs / 10000) * 100) : 100;
                e.progress.style.width = pct.toFixed(1) + '%';
            }
        }
    ];

    // Pure visual miniature thumbnails (no numbers/names) for the Liquid Glass template drawer
    const MINI_PREVIEWS = {
        'crt-vcr': `
            <div class="mp-crt">
                <div class="mp-crt-box">
                    <div class="mp-crt-screen"><i></i><b></b></div>
                    <div class="mp-crt-dials"><span></span><span></span></div>
                </div>
                <div class="mp-crt-hud"><span class="mp-dot-red"></span><span class="mp-bars-mini"><i></i><i></i><i></i></span></div>
            </div>`,
        'constellation': `
            <svg class="mp-const" viewBox="0 0 120 70" aria-hidden="true">
                <line x1="18" y1="48" x2="46" y2="20" stroke="#60a5fa" stroke-width="1.3" opacity="0.5"/>
                <line x1="46" y1="20" x2="78" y2="42" stroke="#fde68a" stroke-width="1.8"/>
                <line x1="78" y1="42" x2="104" y2="18" stroke="#a5b4fc" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6"/>
                <circle cx="18" cy="48" r="2.2" fill="#93c5fd"/>
                <circle cx="46" cy="20" r="2.8" fill="#bfdbfe"/>
                <circle cx="78" cy="42" r="5" fill="#ffffff"/>
                <circle cx="78" cy="42" r="9" fill="#93c5fd" opacity="0.35"/>
                <circle cx="104" cy="18" r="2.2" fill="#818cf8"/>
            </svg>`,
        'rose-briar': `
            <svg class="mp-rose" viewBox="0 0 120 70" aria-hidden="true">
                <rect width="120" height="70" fill="#a81214"/>
                <path d="M22 46 Q35 20 55 34 T98 20" fill="none" stroke="#2D5BFF" stroke-width="2.4" stroke-linecap="round"/>
                <rect x="20" y="30" width="80" height="9" rx="3" fill="#FFF8F2" opacity="0.92"/>
                <path d="M40 30 Q62 14 82 32" fill="none" stroke="#2D5BFF" stroke-width="2.2" stroke-linecap="round"/>
                <circle cx="38" cy="24" r="6.5" fill="#FFF1E0"/>
                <circle cx="38" cy="24" r="3" fill="none" stroke="#FF3B1F" stroke-width="1.3"/>
                <circle cx="68" cy="36" r="7" fill="#FFB7C5"/>
                <circle cx="68" cy="36" r="3.2" fill="none" stroke="#FFFFFF" stroke-width="1.3"/>
                <circle cx="94" cy="22" r="6" fill="#FFD23F"/>
                <circle cx="94" cy="22" r="2.7" fill="none" stroke="#FFF6E8" stroke-width="1.2"/>
            </svg>`,
        'kinetic-pop': `
            <svg class="mp-kinetic" viewBox="0 0 120 70" aria-hidden="true">
                <rect width="120" height="70" fill="#F6EAD2"/>
                <circle cx="98" cy="20" r="10" fill="#F26D99"/>
                <circle cx="98" cy="34" r="10" fill="#D5D262"/>
                <circle cx="98" cy="49" r="10" fill="none" stroke="#F26D99" stroke-width="1.2"/>
                <rect x="14" y="16" width="52" height="16" rx="4" fill="#D5D262"/>
                <rect x="20" y="34" width="44" height="11" rx="3" fill="#F26D99"/>
                <line x1="16" y1="53" x2="76" y2="53" stroke="#F26D99" stroke-width="2"/>
            </svg>`,
        'fisheye-3d': `
            <svg class="mp-fisheye" viewBox="0 0 120 70" aria-hidden="true">
                <defs>
                    <radialGradient id="mpFishBg">
                        <stop offset="0%" stop-color="#172554"/>
                        <stop offset="72%" stop-color="#060919"/>
                        <stop offset="100%" stop-color="#020308"/>
                    </radialGradient>
                </defs>
                <rect width="120" height="70" fill="url(#mpFishBg)"/>
                <ellipse cx="60" cy="35" rx="52" ry="32" fill="none" stroke="#38bdf8" stroke-width="1" opacity="0.32"/>
                <path d="M12 16 Q60 3 108 16" fill="none" stroke="#38bdf8" stroke-width="0.9" opacity="0.38"/>
                <path d="M12 54 Q60 67 108 54" fill="none" stroke="#818cf8" stroke-width="0.9" opacity="0.38"/>
                <line x1="30" y1="22" x2="64" y2="36" stroke="#38bdf8" stroke-width="1.2" opacity="0.55"/>
                <rect x="20" y="15" width="22" height="12" rx="3" fill="#0f172a" stroke="#60a5fa" stroke-width="1" opacity="0.65"/>
                <rect x="44" y="25" width="40" height="20" rx="5" fill="#0f172a" stroke="#38bdf8" stroke-width="1.6"/>
                <rect x="51" y="32" width="26" height="4.5" rx="2" fill="#f8fafc"/>
                <circle cx="60" cy="35" r="34" fill="none" stroke="#93c5fd" stroke-width="0.8" opacity="0.3"/>
            </svg>`,
        'newsprint-cut': `
            <svg class="mp-newsprint" viewBox="0 0 120 70" aria-hidden="true">
                <rect width="120" height="70" fill="#efece0"/>
                <rect x="14" y="10" width="84" height="4" rx="1" fill="#1a1916" opacity="0.2"/>
                <rect x="10" y="20" width="96" height="4.5" rx="1" fill="#1a1916" opacity="0.45"/>
                <rect x="44" y="29.5" width="32" height="11" rx="1" fill="#f7ee4c"/>
                <rect x="12" y="33" width="26" height="4.5" rx="1" fill="#1a1916" opacity="0.85"/>
                <rect x="47" y="33" width="26" height="4.5" rx="1" fill="#151411"/>
                <rect x="82" y="33" width="26" height="4.5" rx="1" fill="#1a1916" opacity="0.85"/>
                <rect x="16" y="45.5" width="88" height="4.5" rx="1" fill="#1a1916" opacity="0.45"/>
                <rect x="12" y="56" width="80" height="4" rx="1" fill="#1a1916" opacity="0.2"/>
            </svg>`,
        'fav-mix': `
            <svg class="mp-favmix" viewBox="0 0 120 70" aria-hidden="true">
                <rect x="0" y="0" width="60" height="35" fill="#091538"/>
                <rect x="60" y="0" width="60" height="35" fill="#a81214"/>
                <rect x="0" y="35" width="60" height="35" fill="#efece0"/>
                <rect x="60" y="35" width="60" height="35" fill="#F6EAD2"/>
                <line x1="60" y1="0" x2="60" y2="70" stroke="#0b0d14" stroke-width="1.5" opacity="0.55"/>
                <line x1="0" y1="35" x2="120" y2="35" stroke="#0b0d14" stroke-width="1.5" opacity="0.55"/>
                <rect x="14" y="13" width="32" height="9" rx="2" fill="#38bdf8" opacity="0.55"/>
                <circle cx="90" cy="17.5" r="7" fill="#FFB7C5"/>
                <rect x="14" y="49" width="32" height="7" rx="1" fill="#f7ee4c"/>
                <rect x="74" y="47" width="32" height="10" rx="3" fill="#F26D99"/>
                <circle cx="60" cy="35" r="14.5" fill="#0c0f18" stroke="#fbbf24" stroke-width="1.8"/>
                <path d="M60 24.5 L63.1 30.8 L70 31.8 L65 36.7 L66.2 43.6 L60 40.3 L53.8 43.6 L55 36.7 L50 31.8 L56.9 30.8 Z" fill="#fde047"/>
            </svg>`
    };

    global.LyricTemplates = {
        list: TEMPLATES,
        previews: MINI_PREVIEWS,
        formatTime
    };
})(window);
