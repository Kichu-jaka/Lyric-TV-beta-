(function (global) {
    'use strict';

    function hexToRgb(hex) {
        if (!hex || typeof hex !== 'string') return [92, 225, 255];
        const clean = hex.replace('#', '').trim();
        const full = clean.length === 3
            ? clean.split('').map(c => c + c).join('')
            : clean;
        if (full.length !== 6) return [92, 225, 255];
        const n = parseInt(full, 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function hslToRgb(h, s, l) {
        h = ((h % 360) + 360) % 360 / 360;
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        const hue2rgb = (t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        return [
            Math.round(hue2rgb(h + 1 / 3) * 255),
            Math.round(hue2rgb(h) * 255),
            Math.round(hue2rgb(h - 1 / 3) * 255)
        ];
    }

    function rgbToHue(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        if (d === 0) return { h: 0, s: 0, l: (max + min) / 2 };
        const l = (max + min) / 2;
        const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        let h;
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
        else if (max === g) h = ((b - r) / d + 2);
        else h = ((r - g) / d + 4);
        return { h: h * 60, s, l };
    }

    function boostVibrancy(rgb) {
        const { h, s, l } = rgbToHue(rgb[0], rgb[1], rgb[2]);
        const ns = Math.max(0.68, Math.min(0.96, s * 1.25));
        const nl = Math.max(0.46, Math.min(0.66, l < 0.35 ? 0.52 : l));
        return hslToRgb(h, ns, nl);
    }

    class EdgeGlowEngine {
        constructor(canvasEl) {
            this.canvas = canvasEl;
            this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
            if (this.canvas) {
                this.canvas.width = 320;
                this.canvas.height = 180;
            }
            this._sampleCanvas = document.createElement('canvas');
            this._sampleCanvas.width = 24;
            this._sampleCanvas.height = 24;
            this._sampleCtx = this._sampleCanvas.getContext('2d');

            this.curC1 = [92, 225, 255];
            this.curC2 = [255, 75, 110];
            this.curC3 = [125, 140, 255];

            this.targetC1 = [92, 225, 255];
            this.targetC2 = [255, 75, 110];
            this.targetC3 = [125, 140, 255];

            this._lastArtUrl = '';
            this._phase = 0;
            this._smoothBass = 0;
            this._smoothMid = 0;
            this._smoothHigh = 0;
        }

        setPaletteFromHex(hex1, hex2) {
            const c1 = boostVibrancy(hexToRgb(hex1));
            const c2 = boostVibrancy(hexToRgb(hex2 || hex1));
            this.targetC1 = c1;
            this.targetC2 = c2;
            const h1 = rgbToHue(c1[0], c1[1], c1[2]).h;
            this.targetC3 = hslToRgb((h1 + 140) % 360, 0.85, 0.62);
        }

        setTrackFallback(title, artist, templateAccent) {
            const seedStr = (artist || '') + '|' + (title || '');
            let hash = 2166136261;
            for (let i = 0; i < seedStr.length; i++) {
                hash ^= seedStr.charCodeAt(i);
                hash = Math.imul(hash, 16777619);
            }
            if (!seedStr || seedStr === '|') {
                const ac = boostVibrancy(hexToRgb(templateAccent || '#5ce1ff'));
                const h = rgbToHue(ac[0], ac[1], ac[2]).h;
                this.targetC1 = ac;
                this.targetC2 = hslToRgb((h + 55) % 360, 0.85, 0.56);
                this.targetC3 = hslToRgb((h + 190) % 360, 0.82, 0.6);
                return;
            }
            const h1 = Math.abs(hash) % 360;
            const h2 = (h1 + 58 + (Math.abs(hash >> 8) % 60)) % 360;
            const h3 = (h1 + 185) % 360;
            this.targetC1 = hslToRgb(h1, 0.88, 0.56);
            this.targetC2 = hslToRgb(h2, 0.86, 0.58);
            this.targetC3 = hslToRgb(h3, 0.82, 0.62);
        }

        extractFromArtwork(url) {
            if (!url || url === this._lastArtUrl) return;
            this._lastArtUrl = url;
            const img = new Image();
            img.onload = () => {
                if (this._lastArtUrl !== url) return;
                try {
                    const sctx = this._sampleCtx;
                    sctx.clearRect(0, 0, 24, 24);
                    sctx.drawImage(img, 0, 0, 24, 24);
                    const data = sctx.getImageData(0, 0, 24, 24).data;

                    // 12 hue buckets weighted by saturation
                    const buckets = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
                    for (let i = 0; i < data.length; i += 4) {
                        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                        if (a < 128) continue;
                        const { h, s, l } = rgbToHue(r, g, b);
                        if (l < 0.08 || l > 0.92) continue;
                        const weight = (0.15 + s * 2.4) * (1 - Math.abs(l - 0.5) * 0.9);
                        const idx = Math.floor(((h % 360) / 360) * 12) % 12;
                        buckets[idx].r += r * weight;
                        buckets[idx].g += g * weight;
                        buckets[idx].b += b * weight;
                        buckets[idx].w += weight;
                    }

                    buckets.sort((a, b) => b.w - a.w);
                    if (buckets[0].w > 0) {
                        const b0 = buckets[0];
                        const c1 = boostVibrancy([b0.r / b0.w, b0.g / b0.w, b0.b / b0.w]);
                        const h1 = rgbToHue(c1[0], c1[1], c1[2]).h;

                        let c2 = null;
                        for (let k = 1; k < buckets.length; k++) {
                            if (buckets[k].w <= b0.w * 0.08) break;
                            const cand = [buckets[k].r / buckets[k].w, buckets[k].g / buckets[k].w, buckets[k].b / buckets[k].w];
                            const hc = rgbToHue(cand[0], cand[1], cand[2]).h;
                            const diff = Math.min(Math.abs(hc - h1), 360 - Math.abs(hc - h1));
                            if (diff >= 35) {
                                c2 = boostVibrancy(cand);
                                break;
                            }
                        }
                        if (!c2) c2 = hslToRgb((h1 + 52) % 360, 0.85, 0.56);
                        const h2 = rgbToHue(c2[0], c2[1], c2[2]).h;

                        this.targetC1 = c1;
                        this.targetC2 = c2;
                        this.targetC3 = hslToRgb((h1 + h2) * 0.5 + 180, 0.82, 0.62);
                    }
                } catch {
                    // Keep fallback colors if image read fails
                }
            };
            img.src = url;
        }

        _lerpColors() {
            const k = 0.055;
            for (let i = 0; i < 3; i++) {
                this.curC1[i] += (this.targetC1[i] - this.curC1[i]) * k;
                this.curC2[i] += (this.targetC2[i] - this.curC2[i]) * k;
                this.curC3[i] += (this.targetC3[i] - this.curC3[i]) * k;
            }
        }

        _rgba(rgb, alpha) {
            return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha.toFixed(3)})`;
        }

        getPalette() {
            return {
                c1: this.curC1.slice(),
                c2: this.curC2.slice(),
                c3: this.curC3.slice(),
                t1: this.targetC1.slice()
            };
        }

        render(spectrum, peak, playing, intensity = 1.0) {
            if (!this.ctx) return;
            this._lerpColors();
            const ctx = this.ctx;
            const w = this.canvas.width;
            const h = this.canvas.height;
            const mult = Math.max(0, Math.min(2.0, typeof intensity === 'number' ? intensity : 1.0));
            if (mult <= 0.01) {
                ctx.clearRect(0, 0, w, h);
                return;
            }

            // Compute bass, mid, high energy from 24-band spectrum
            let bass = 0, mid = 0, high = 0;
            for (let i = 0; i < 5; i++) bass += (spectrum[i] || 0);
            for (let i = 5; i < 14; i++) mid += (spectrum[i] || 0);
            for (let i = 14; i < 24; i++) high += (spectrum[i] || 0);
            bass /= 5; mid /= 9; high /= 10;

            this._smoothBass = bass > this._smoothBass ? (this._smoothBass * 0.52 + bass * 0.48) : (this._smoothBass * 0.82 + bass * 0.18);
            this._smoothMid = mid > this._smoothMid ? (this._smoothMid * 0.56 + mid * 0.44) : (this._smoothMid * 0.84 + mid * 0.16);
            this._smoothHigh = high > this._smoothHigh ? (this._smoothHigh * 0.6 + high * 0.4) : (this._smoothHigh * 0.85 + high * 0.15);

            const speed = playing ? (0.01 + this._smoothBass * 0.042 + peak * 0.022) : 0.004;
            this._phase += speed;

            ctx.clearRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'lighter';

            const baseAlpha = (playing ? (0.28 + peak * 0.42 + this._smoothBass * 0.25) : 0.16) * mult;
            const spreadScale = 0.65 + mult * 0.35;

            // Orbiting perimeter glow blobs that travel around all 4 edges with the music
            const nodes = [
                { angle: this._phase, color: this.curC1, energy: this._smoothBass, radius: (95 + this._smoothBass * 65) * spreadScale },
                { angle: this._phase + Math.PI * 0.68, color: this.curC2, energy: this._smoothMid, radius: (90 + this._smoothMid * 60) * spreadScale },
                { angle: this._phase + Math.PI * 1.35, color: this.curC3, energy: this._smoothHigh, radius: (85 + this._smoothHigh * 55) * spreadScale },
                { angle: -this._phase * 0.7 + 1.1, color: this.curC2, energy: peak, radius: (80 + peak * 55) * spreadScale }
            ];

            for (const n of nodes) {
                const px = w * (0.5 + 0.52 * Math.cos(n.angle));
                const py = h * (0.5 + 0.52 * Math.sin(n.angle));
                const alpha = Math.min(0.95, baseAlpha * (0.65 + n.energy * 0.85));
                const grad = ctx.createRadialGradient(px, py, 2, px, py, n.radius);
                grad.addColorStop(0, this._rgba(n.color, alpha));
                grad.addColorStop(0.5, this._rgba(n.color, alpha * 0.38));
                grad.addColorStop(1, this._rgba(n.color, 0));
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(px, py, n.radius, 0, Math.PI * 2);
                ctx.fill();
            }

            // Steady breathing edge border wash (Left/Right/Top/Bottom)
            const edgeSpreadX = (24 + this._smoothBass * 30 + peak * 18) * spreadScale;
            const edgeSpreadY = (30 + this._smoothBass * 34 + peak * 22) * spreadScale;

            // Top edge + sweeping high-frequency highlight
            const topG = ctx.createLinearGradient(0, 0, 0, edgeSpreadY);
            topG.addColorStop(0, this._rgba(this.curC3, Math.min(0.95, (0.28 + this._smoothHigh * 0.42 + peak * 0.18) * mult)));
            topG.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = topG;
            ctx.fillRect(0, 0, w, edgeSpreadY);

            const topSweepX = w * (0.5 + 0.38 * Math.sin(this._phase * 0.9));
            const topSpot = ctx.createRadialGradient(topSweepX, 0, 2, topSweepX, 0, (120 + this._smoothHigh * 60) * spreadScale);
            topSpot.addColorStop(0, this._rgba(this.curC2, Math.min(0.95, (0.34 + this._smoothHigh * 0.45) * mult)));
            topSpot.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = topSpot;
            ctx.fillRect(0, 0, w, edgeSpreadY * 1.6);

            // Bottom edge + sweeping bass bloom
            const botG = ctx.createLinearGradient(0, h, 0, h - edgeSpreadY);
            botG.addColorStop(0, this._rgba(this.curC1, Math.min(0.95, (0.32 + this._smoothBass * 0.48 + peak * 0.18) * mult)));
            botG.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = botG;
            ctx.fillRect(0, h - edgeSpreadY, w, edgeSpreadY);

            const botSweepX = w * (0.5 + 0.38 * Math.cos(this._phase * 0.8 + 1.2));
            const botSpot = ctx.createRadialGradient(botSweepX, h, 2, botSweepX, h, (130 + this._smoothBass * 65) * spreadScale);
            botSpot.addColorStop(0, this._rgba(this.curC1, Math.min(0.95, (0.38 + this._smoothBass * 0.45) * mult)));
            botSpot.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = botSpot;
            ctx.fillRect(0, h - edgeSpreadY * 1.6, w, edgeSpreadY * 1.6);

            // Left & Right edges
            const leftG = ctx.createLinearGradient(0, 0, edgeSpreadX * 1.3, 0);
            leftG.addColorStop(0, this._rgba(this.curC2, Math.min(0.95, (0.22 + this._smoothMid * 0.38) * mult)));
            leftG.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = leftG;
            ctx.fillRect(0, 0, edgeSpreadX * 1.3, h);

            const rightG = ctx.createLinearGradient(w, 0, w - edgeSpreadX * 1.3, 0);
            rightG.addColorStop(0, this._rgba(this.curC1, Math.min(0.95, (0.22 + this._smoothMid * 0.38) * mult)));
            rightG.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = rightG;
            ctx.fillRect(w - edgeSpreadX * 1.3, 0, edgeSpreadX * 1.3, h);

            // Elliptical interior cutout so Top, Bottom, Left, and Right all keep a balanced perimeter glow
            ctx.globalCompositeOperation = 'destination-out';
            ctx.save();
            ctx.translate(w * 0.5, h * 0.5);
            ctx.scale(1, h / w);
            const rx = w * 0.44;
            const centerMask = ctx.createRadialGradient(0, 0, rx * 0.45, 0, 0, rx);
            centerMask.addColorStop(0, 'rgba(0, 0, 0, 1)');
            centerMask.addColorStop(0.68, 'rgba(0, 0, 0, 0.92)');
            centerMask.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = centerMask;
            ctx.beginPath();
            ctx.arc(0, 0, rx, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            ctx.globalCompositeOperation = 'source-over';
        }
    }

    global.EdgeGlowEngine = EdgeGlowEngine;
})(window);
