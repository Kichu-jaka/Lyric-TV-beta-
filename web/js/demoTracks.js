(function (global) {
    'use strict';

    const DEMO_TRACKS = [
        {
            id: 'demo-1',
            title: 'Midnight Signal',
            artist: 'Analog Ghosts',
            album: 'Dead Channel Sessions',
            durationMs: 42000,
            bpm: 96,
            palette: ['#1a2980', '#26d0ce'],
            syncedLyrics: [
                '[00:00.50]Static hums through the copper wire',
                '[00:04.20]Prey on me when the lights go dim',
                '[00:08.50]Blue cathode glow on a sleepless room',
                '[00:12.60]Every word flickers back to life',
                '[00:16.80]Turn the dial past channel nine',
                '[00:21.00]Catch the echo of a phantom tape',
                '[00:25.20]We were ghosts in the scanline haze',
                '[00:29.50]Sing it slow till the signal fades',
                '[00:34.20]Rewind the night one more time',
                '[00:38.50]Hold the frame in cobalt blue'
            ].join('\n')
        },
        {
            id: 'demo-2',
            title: 'Neon Rain',
            artist: 'Kaito & The Mirrors',
            album: 'Highway 1986',
            durationMs: 40000,
            bpm: 108,
            palette: ['#ff2a85', '#00f0ff'],
            syncedLyrics: [
                '[00:00.50]Headlights blur on the wet asphalt',
                '[00:04.50]Radio plays an old cassette',
                '[00:08.60]Dashboard glowing in electric mint',
                '[00:12.80]Counting miles to the edge of town',
                '[00:17.00]Midnight rain on the windshield glass',
                '[00:21.20]Every drop holds a city spark',
                '[00:25.40]Don’t look back in the rearview haze',
                '[00:29.60]Keep the stereo turned up loud',
                '[00:34.00]Chasing static till the break of dawn'
            ].join('\n')
        },
        {
            id: 'demo-3',
            title: 'Velvet Needle',
            artist: 'Clara Vance',
            album: 'Side B (Late Night LP)',
            durationMs: 40000,
            bpm: 82,
            palette: ['#f59e0b', '#78350f'],
            syncedLyrics: [
                '[00:00.60]Drop the needle on a dusty groove',
                '[00:04.80]Warm tube amber fills the wooden room',
                '[00:09.20]Thirty-three revolutions of a quiet heart',
                '[00:13.80]Spinning slowly in the candlelight',
                '[00:18.20]Every crackle tells a softer truth',
                '[00:22.80]Brass and shadow on the walnut shelf',
                '[00:27.40]Stay a moment till the side runs out',
                '[00:32.20]Lift the tonearm into midnight air'
            ].join('\n')
        }
    ];

    // Gentle optional Web Audio synth + Analyser so Demo Mode has real reactive audio bars
    class DemoAudioEngine {
        constructor() {
            this.ctx = null;
            this.analyser = null;
            this.gain = null;
            this.freqData = null;
            this.isMuted = true; // Starts muted so it doesn't startle user; toggleable in dock
            this._timer = null;
            this._step = 0;
            this._bpm = 96;
        }

        ensureContext() {
            if (this.ctx) return;
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            this.ctx = new AudioCtx();
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 128;
            this.gain = this.ctx.createGain();
            this.gain.gain.value = this.isMuted ? 0 : 0.18;
            this.gain.connect(this.analyser);
            this.analyser.connect(this.ctx.destination);
            this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
        }

        setMuted(muted) {
            this.isMuted = muted;
            if (!muted) this.ensureContext();
            if (this.ctx && this.ctx.state === 'suspended' && !muted) {
                this.ctx.resume().catch(() => {});
            }
            if (this.gain && this.ctx) {
                this.gain.gain.setTargetAtTime(muted ? 0 : 0.18, this.ctx.currentTime, 0.04);
            }
        }

        start(bpm) {
            this._bpm = bpm || 96;
            if (this._timer) clearInterval(this._timer);
            const intervalMs = Math.round((60 / this._bpm / 2) * 1000);
            this._timer = setInterval(() => this._triggerNote(), intervalMs);
        }

        stop() {
            if (this._timer) {
                clearInterval(this._timer);
                this._timer = null;
            }
        }

        _triggerNote() {
            if (!this.ctx || this.isMuted || this.ctx.state !== 'running') return;
            const now = this.ctx.currentTime;
            const notes = [130.81, 155.56, 196.0, 233.08, 261.63, 196.0, 174.61, 155.56];
            const freq = notes[this._step % notes.length];

            const osc = this.ctx.createOscillator();
            const env = this.ctx.createGain();
            osc.type = (this._step % 4 === 0) ? 'triangle' : 'sine';
            osc.frequency.setValueAtTime(freq, now);

            env.gain.setValueAtTime(0.001, now);
            env.gain.exponentialRampToValueAtTime(0.28, now + 0.03);
            env.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

            osc.connect(env);
            env.connect(this.gain);
            osc.start(now);
            osc.stop(now + 0.36);

            // Soft kick thump on downbeats
            if (this._step % 4 === 0) {
                const kick = this.ctx.createOscillator();
                const kEnv = this.ctx.createGain();
                kick.type = 'sine';
                kick.frequency.setValueAtTime(115, now);
                kick.frequency.exponentialRampToValueAtTime(42, now + 0.14);
                kEnv.gain.setValueAtTime(0.55, now);
                kEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
                kick.connect(kEnv);
                kEnv.connect(this.gain);
                kick.start(now);
                kick.stop(now + 0.2);
            }
            this._step++;
        }

        getSpectrum(out24, timeMs, playing) {
            if (this.analyser && !this.isMuted && this.ctx && this.ctx.state === 'running' && playing) {
                this.analyser.getByteFrequencyData(this.freqData);
                for (let i = 0; i < 24; i++) {
                    const idx = Math.min(this.freqData.length - 1, Math.floor(i * 1.4));
                    out24[i] = this.freqData[idx] / 255;
                }
                return;
            }
            // Rhythmic ambient pulse when muted in demo mode so template visualizers stay alive
            if (!playing) {
                for (let i = 0; i < 24; i++) out24[i] *= 0.85;
                return;
            }
            const beatPhase = (timeMs / 1000) * (this._bpm / 60) * Math.PI * 2;
            const kick = Math.pow(Math.max(0, Math.cos(beatPhase * 0.5)), 4);
            for (let i = 0; i < 24; i++) {
                const bassWeight = Math.exp(-i * 0.14);
                const wave = 0.5 + 0.5 * Math.sin(timeMs * 0.006 + i * 0.55) * Math.cos(timeMs * 0.003 - i * 0.3);
                const val = Math.min(1, kick * bassWeight * 0.85 + wave * 0.42 + 0.06);
                out24[i] = out24[i] * 0.55 + val * 0.45;
            }
        }
    }

    global.DemoTracks = {
        list: DEMO_TRACKS,
        DemoAudioEngine
    };
})(window);
