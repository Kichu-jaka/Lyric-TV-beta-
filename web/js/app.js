(function () {
    'use strict';

    const templates = window.LyricTemplates.list;
    const formatTime = window.LyricTemplates.formatTime;
    const demoList = window.DemoTracks.list;
    const demoAudio = new window.DemoTracks.DemoAudioEngine();

    // DOM Elements
    const bgCanvas = document.getElementById('scene-bg-canvas');
    const bgCtx = bgCanvas.getContext('2d');
    const edgeGlow = new window.EdgeGlowEngine(document.getElementById('edge-glow-canvas'));
    const tplRoot = document.getElementById('template-root');
    const tplStrip = document.getElementById('template-strip');
    const statusDot = document.getElementById('status-dot');
    const sourceLabel = document.getElementById('source-label');
    const lyricStatusLabel = document.getElementById('lyric-status-label');

    const btnAuto = document.getElementById('btn-mode-auto');
    const btnDemo = document.getElementById('btn-mode-demo');
    const btnDemoSound = document.getElementById('btn-demo-sound');
    const btnLocalFile = document.getElementById('btn-local-file');
    const fileInput = document.getElementById('file-input');

    const bootLoader = document.getElementById('boot-loader');
    const bootProgressBar = document.getElementById('boot-progress-bar');
    const bootStatus = document.getElementById('boot-status');

    const spMiniArt = document.getElementById('sp-mini-art');
    const spMiniTitle = document.getElementById('sp-mini-title');
    const spMiniArtist = document.getElementById('sp-mini-artist');
    const spLinkPill = document.getElementById('sp-link-pill');
    const btnImportSpotify = document.getElementById('btn-import-spotify');
    const btnSkipBack = document.getElementById('btn-skip-back');
    const btnSkipFwd = document.getElementById('btn-skip-fwd');

    const btnPrev = document.getElementById('btn-prev');
    const btnPlay = document.getElementById('btn-play');
    const btnNext = document.getElementById('btn-next');
    const scrubber = document.getElementById('scrubber');
    const lblCurTime = document.getElementById('lbl-cur-time');
    const lblDurTime = document.getElementById('lbl-dur-time');

    const btnOffMinus5 = document.getElementById('btn-off-minus5');
    const btnOffMinus = document.getElementById('btn-off-minus');
    const btnOffPlus = document.getElementById('btn-off-plus');
    const btnOffPlus5 = document.getElementById('btn-off-plus5');
    const lblOffset = document.getElementById('lbl-offset');
    const btnReveal = document.getElementById('btn-reveal');
    const btnFx = document.getElementById('btn-fx');
    const glowSlider = document.getElementById('glow-slider');
    const lblGlowVal = document.getElementById('lbl-glow-val');
    const btnLyricsModal = document.getElementById('btn-lyrics-modal');
    const btnSpotifyModal = document.getElementById('btn-spotify-modal');
    const btnFavTpl = document.getElementById('btn-fav-tpl');
    const btnFullscreen = document.getElementById('btn-fullscreen');

    const lyricsModal = document.getElementById('lyrics-modal');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const modalSearchInput = document.getElementById('modal-search-input');
    const btnModalSearch = document.getElementById('btn-modal-search');
    const modalResults = document.getElementById('modal-results');
    const modalLrcEditor = document.getElementById('modal-lrc-editor');
    const btnSaveLrc = document.getElementById('btn-save-lrc');
    const btnSyncFirst = document.getElementById('btn-sync-first');
    const btnSyncReset = document.getElementById('btn-sync-reset');

    const spotifyModal = document.getElementById('spotify-modal');
    const btnCloseSpotify = document.getElementById('btn-close-spotify');
    const spotifyStatusText = document.getElementById('spotify-status-text');
    const spotifyRedirectUri = document.getElementById('spotify-redirect-uri');
    const spotifyClientId = document.getElementById('spotify-client-id');
    const btnSpotifyConnect = document.getElementById('btn-spotify-connect');
    const btnSpotifyDisconnect = document.getElementById('btn-spotify-disconnect');
    const spotifyErrorText = document.getElementById('spotify-error-text');
    const spotifyTrackUrl = document.getElementById('spotify-track-url');
    const btnSpotifyImportUrl = document.getElementById('btn-spotify-import-url');
    const spotifyImportStatus = document.getElementById('spotify-import-status');

    const dropOverlay = document.getElementById('drop-overlay');
    const localAudioEl = document.getElementById('local-audio');
    const topPill = document.getElementById('top-pill');
    const leftDrawer = document.getElementById('left-drawer');
    const rightDrawer = document.getElementById('right-drawer');
    const edgeHintLeft = document.getElementById('edge-hint-left');
    const edgeHintRight = document.getElementById('edge-hint-right');

    // App State
    const REVEAL_MODES = [
        { id: 'type', label: 'Type: VCR' },
        { id: 'karaoke', label: 'Type: Karaoke' },
        { id: 'fade', label: 'Type: Glow' }
    ];
    const FX_LEVELS = [
        { id: 'full', label: 'FX: Full', cls: '' },
        { id: 'subtle', label: 'FX: Subtle', cls: 'fx-subtle' },
        { id: 'clean', label: 'FX: Clean', cls: 'fx-clean' }
    ];

    let activeTemplate = templates[0];
    let favoriteIds = loadFavorites();
    let sourcePref = 'auto'; // 'auto' | 'demo' | 'local'
    let activeSource = 'demo'; // 'live' | 'demo' | 'local'
    let revealIdx = 0;
    let fxIdx = 0;
    let glowIntensity = 100;

    // Live Windows GSMTC state
    let live = {
        hasSession: false,
        sourceApp: '',
        title: '',
        artist: '',
        album: '',
        status: 'None',
        playbackRate: 1.0,
        basePosMs: 0,
        durationMs: 0,
        receivedPerfMs: performance.now(),
        hasThumbnail: false,
        trackKey: '',
        spotifyConnected: false,
        spotifyActive: false,
        peak: 0,
        spectrum: new Array(24).fill(0)
    };
    let lastCardArtUrl = '';

    // Demo state
    let demoIdx = 0;
    let demoPlaying = true;
    let demoPosMs = 3800; // Starts right near "Prey on me..." on first boot!
    let demoLastPerf = performance.now();
    let demoSpectrum = new Array(24).fill(0);

    // Local audio state
    let localMeta = { title: '', artist: '', album: '', durationMs: 0, trackKey: '' };
    let localCtx = null;
    let localAnalyser = null;
    let localFreqData = null;
    let localSpectrum = new Array(24).fill(0);

    // Parsed lyrics cache for active track
    let currentTrackKey = '';
    let currentRawLrc = '';
    let currentParsed = { isSynced: false, lines: [] };
    let lyricFetchStatus = 'Ready';
    let offsetMs = 0;
    let artworkUrl = '';

    // UI Auto-hide
    let uiForceHidden = false;
    let isScrubbing = false;

    // --- Initialize Canvas & Template Switcher ---
    function resizeCanvas() {
        const dpr = Math.min(1.5, window.devicePixelRatio || 1);
        bgCanvas.width = Math.floor(window.innerWidth * dpr);
        bgCanvas.height = Math.floor(window.innerHeight * dpr);
    }
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();

    function loadFavorites() {
        try {
            const raw = localStorage.getItem('lyrictv.favorites');
            const parsed = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(parsed)) return [];
            const validIds = new Set(templates.filter(t => !t.isMeta && t.id !== 'fav-mix').map(t => t.id));
            return parsed.filter((id, idx) => validIds.has(id) && parsed.indexOf(id) === idx);
        } catch {
            return [];
        }
    }

    function saveFavorites() {
        try {
            localStorage.setItem('lyrictv.favorites', JSON.stringify(favoriteIds));
        } catch {}
    }

    function isFavorite(tplId) {
        return favoriteIds.includes(tplId);
    }

    function syncBodyThemeClass(visualTplId) {
        document.body.classList.toggle('tpl-kinetic', visualTplId === 'kinetic-pop');
        document.body.classList.toggle('tpl-newsprint', visualTplId === 'newsprint-cut');
    }

    function syncFavoritesUI() {
        document.querySelectorAll('.tpl-fav-btn').forEach(star => {
            const fav = isFavorite(star.dataset.id);
            star.classList.toggle('is-fav', fav);
            star.innerHTML = fav ? '&#9733;' : '&#9734;';
            star.setAttribute('aria-pressed', fav ? 'true' : 'false');
            star.title = fav ? 'Remove from Favorites' : 'Add to Favorites';
        });
        const mixBadge = document.querySelector('[data-role="favmix-count"]');
        if (mixBadge) {
            mixBadge.textContent = favoriteIds.length > 0 ? `★ ${favoriteIds.length}` : 'ALL';
        }
        if (btnFavTpl) {
            if (activeTemplate && activeTemplate.id === 'fav-mix') {
                btnFavTpl.classList.toggle('is-fav', favoriteIds.length > 0);
                btnFavTpl.innerHTML = `&#9733; Mix (${favoriteIds.length > 0 ? favoriteIds.length : 'All'})`;
                btnFavTpl.title = 'Open Template Gallery to star/unstar favourites';
            } else {
                const fav = activeTemplate ? isFavorite(activeTemplate.id) : false;
                btnFavTpl.classList.toggle('is-fav', fav);
                btnFavTpl.innerHTML = fav ? '&#9733; Fav' : '&#9734; Fav';
                btnFavTpl.title = fav ? 'Remove current template from Favorites' : 'Add current template to Favorites';
            }
        }
    }

    function toggleFavorite(tplId) {
        const tpl = templates.find(t => t.id === tplId);
        if (!tpl || tpl.isMeta || tpl.id === 'fav-mix') return;
        if (isFavorite(tplId)) {
            favoriteIds = favoriteIds.filter(id => id !== tplId);
        } else {
            favoriteIds = [...favoriteIds, tplId];
        }
        saveFavorites();
        syncFavoritesUI();
    }

    function selectTemplate(tplId) {
        const found = templates.find(t => t.id === tplId) || templates[0];
        if (activeTemplate && activeTemplate !== found && typeof activeTemplate.destroy === 'function') {
            activeTemplate.destroy();
        }
        activeTemplate = found;
        localStorage.setItem('lyrictv.template', found.id);
        syncBodyThemeClass(found.id);
        tplRoot.classList.remove('tpl-swap');
        void tplRoot.offsetWidth;
        tplRoot.classList.add('tpl-swap');
        activeTemplate.build(tplRoot);
        document.querySelectorAll('.tpl-preview-card').forEach(ch => {
            ch.classList.toggle('active', ch.dataset.id === found.id);
        });
        syncFavoritesUI();
    }

    function buildTemplateStrip() {
        const previews = window.LyricTemplates.previews || {};
        tplStrip.innerHTML = '';
        templates.forEach((tpl, i) => {
            const btn = document.createElement('button');
            btn.className = 'tpl-preview-card';
            btn.dataset.id = tpl.id;
            btn.style.setProperty('--chip-accent', tpl.accent);
            btn.style.animationDelay = (i * 28) + 'ms';
            btn.setAttribute('aria-label', tpl.name);
            btn.innerHTML = previews[tpl.id] || '';
            if (!tpl.isMeta && tpl.id !== 'fav-mix') {
                const star = document.createElement('span');
                star.className = 'tpl-fav-btn';
                star.dataset.id = tpl.id;
                star.setAttribute('role', 'button');
                star.setAttribute('tabindex', '0');
                star.innerHTML = '&#9734;';
                star.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleFavorite(tpl.id);
                });
                star.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleFavorite(tpl.id);
                    }
                });
                btn.appendChild(star);
            } else if (tpl.id === 'fav-mix') {
                const count = document.createElement('span');
                count.className = 'tpl-favmix-count';
                count.dataset.role = 'favmix-count';
                btn.appendChild(count);
            }
            btn.addEventListener('click', () => selectTemplate(tpl.id));
            tplStrip.appendChild(btn);
        });
        syncFavoritesUI();
    }

    // --- Offset Storage ---
    function loadOffsetForTrack(key) {
        if (!key) return 0;
        const saved = localStorage.getItem('lyrictv.offset.' + key);
        return saved ? (parseInt(saved, 10) || 0) : 0;
    }

    function setOffset(newMs) {
        offsetMs = Math.max(-30000, Math.min(30000, Math.round(newMs)));
        if (currentTrackKey) {
            localStorage.setItem('lyrictv.offset.' + currentTrackKey, String(offsetMs));
        }
        const sec = (offsetMs / 1000).toFixed(1);
        lblOffset.textContent = (offsetMs > 0 ? '+' : '') + sec + 's';
    }

    function refreshEdgeColors(title, artist) {
        if (artworkUrl) {
            edgeGlow.extractFromArtwork(artworkUrl);
        } else if (activeSource === 'demo') {
            const d = demoList[demoIdx];
            if (d && d.palette) edgeGlow.setPaletteFromHex(d.palette[0], d.palette[1]);
            else edgeGlow.setTrackFallback(d ? d.title : '', d ? d.artist : '', activeTemplate.accent);
        } else {
            edgeGlow.setTrackFallback(title, artist, activeTemplate.accent);
        }
    }

    // --- Lyrics Loading ---
    async function loadLyricsForTrack(key, title, artist, album, durationMs) {
        currentTrackKey = key;
        offsetMs = loadOffsetForTrack(key);
        setOffset(offsetMs);

        if (activeSource === 'demo') {
            const d = demoList[demoIdx];
            currentRawLrc = d.syncedLyrics;
            currentParsed = window.LrcParser.parseLrc(d.syncedLyrics, '', d.durationMs);
            lyricFetchStatus = 'Synced (Demo)';
            artworkUrl = '';
            refreshEdgeColors(d.title, d.artist);
            return;
        }

        if (!title) {
            currentRawLrc = '';
            currentParsed = { isSynced: false, lines: [] };
            lyricFetchStatus = 'No track';
            refreshEdgeColors('', '');
            return;
        }

        refreshEdgeColors(title, artist);
        lyricFetchStatus = 'Searching lyrics...';
        currentParsed = { isSynced: false, lines: [] };

        try {
            const q = new URLSearchParams({
                title: title || '',
                artist: artist || '',
                album: album || '',
                duration: String(Math.round((durationMs || 0) / 1000))
            });
            const resp = await fetch('/api/lyrics?' + q.toString());
            const data = await resp.json();
            if (currentTrackKey !== key) return; // Track changed while fetching

            if (data.found) {
                currentRawLrc = data.syncedLyrics || data.plainLyrics || '';
                currentParsed = window.LrcParser.parseLrc(data.syncedLyrics, data.plainLyrics, durationMs);
                const durSec = Math.round((durationMs || 0) / 1000);
                const lyrDur = Math.round(data.lyricsDurationSec || 0);
                const durDiff = (durSec > 10 && lyrDur > 10) ? Math.abs(durSec - lyrDur) : 0;
                lyricFetchStatus = currentParsed.isSynced
                    ? (`Synced (${data.source || 'LRCLIB'})` + (durDiff > 8 ? ` • ~${durDiff}s diff` : ''))
                    : 'Plain lyrics (Auto-timed)';
            } else {
                currentRawLrc = '';
                currentParsed = { isSynced: false, lines: [] };
                lyricFetchStatus = 'No lyrics found (Click Lyrics)';
            }
        } catch {
            if (currentTrackKey === key) lyricFetchStatus = 'Lyrics offline';
        }
    }

    // --- Backend State Polling (Windows GSMTC + WASAPI Loopback Spectrum) ---
    async function pollBackend() {
        try {
            const reqStart = performance.now();
            const resp = await fetch('/api/state', { cache: 'no-store' });
            const data = await resp.json();
            const now = performance.now();
            const rtt = Math.min(200, Math.max(0, now - reqStart));

            const prevTrack = live.trackKey;
            const prevStatus = live.status;
            const prevHasThumb = live.hasThumbnail;
            const rate = data.playbackRate > 0 ? data.playbackRate : 1.0;

            let incomingPos = (data.positionMs || 0) + (data.status === 'Playing' ? rtt * 0.5 * rate : 0);
            if (prevStatus === 'Playing' && data.status === 'Playing' && data.trackKey === prevTrack) {
                const predicted = live.basePosMs + (now - live.receivedPerfMs) * rate;
                if (Math.abs(predicted - incomingPos) < 160) {
                    incomingPos = predicted * 0.5 + incomingPos * 0.5;
                }
            }

            live.hasSession = !!data.hasSession;
            live.sourceApp = data.sourceApp || '';
            live.title = data.title || '';
            live.artist = data.artist || '';
            live.album = data.album || '';
            live.status = data.status || 'None';
            live.playbackRate = rate;
            live.basePosMs = incomingPos;
            live.durationMs = data.durationMs || 0;
            live.receivedPerfMs = now;
            live.hasThumbnail = !!data.hasThumbnail;
            live.trackKey = data.trackKey || '';
            live.spotifyConnected = !!data.spotifyConnected;
            live.spotifyActive = !!data.spotifyActive;
            live.peak = data.audioPeak || 0;
            if (Array.isArray(data.spectrum)) live.spectrum = data.spectrum;
            btnSpotifyModal.classList.toggle('active', !!data.spotifyConnected);
            btnSpotifyModal.textContent = data.spotifyActive ? 'Spotify ✓' : 'Spotify';
            if (spLinkPill) {
                const isSp = live.spotifyActive || live.spotifyConnected || (live.sourceApp && /spotify/i.test(live.sourceApp));
                spLinkPill.classList.toggle('unlinked', !isSp);
                spLinkPill.textContent = live.spotifyActive ? 'Linked ✓' : (live.spotifyConnected ? 'Ready' : (isSp ? 'Spotify' : 'Link'));
            }

            // Auto-switch between Live System and Demo
            if (sourcePref === 'auto') {
                const shouldBeLive = live.hasSession && live.title.trim().length > 0;
                const nextSource = shouldBeLive ? 'live' : 'demo';
                if (nextSource !== activeSource) {
                    activeSource = nextSource;
                    currentTrackKey = ''; // Force reload lyrics for new source
                    if (activeSource === 'live') demoAudio.stop();
                    else demoAudio.start(demoList[demoIdx].bpm);
                }
            }

            if (activeSource === 'live') {
                const liveKey = 'live:' + live.trackKey + ':' + Math.round(live.durationMs / 4000);
                if (liveKey !== currentTrackKey && live.title) {
                    artworkUrl = live.hasThumbnail ? (`/api/artwork?t=${Date.now()}`) : '';
                    loadLyricsForTrack(liveKey, live.title, live.artist, live.album, live.durationMs);
                } else if (live.hasThumbnail && !prevHasThumb) {
                    artworkUrl = `/api/artwork?t=${Date.now()}`;
                    refreshEdgeColors(live.title, live.artist);
                } else if (!live.hasThumbnail && prevTrack !== live.trackKey) {
                    artworkUrl = '';
                    refreshEdgeColors(live.title, live.artist);
                }
            }
        } catch {
            // Backend temporarily unreachable; keep current mode running
        }
    }

    setInterval(pollBackend, 120);
    pollBackend();

    // --- Demo Track Controls ---
    function switchDemoTrack(idx) {
        demoIdx = (idx + demoList.length) % demoList.length;
        demoPosMs = 0;
        demoLastPerf = performance.now();
        const d = demoList[demoIdx];
        demoAudio.start(d.bpm);
        loadLyricsForTrack('demo:' + d.id, d.title, d.artist, d.album, d.durationMs);
    }

    // --- Local File Handling ---
    function ensureLocalAnalyser() {
        if (localCtx) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        localCtx = new AC();
        const src = localCtx.createMediaElementSource(localAudioEl);
        localAnalyser = localCtx.createAnalyser();
        localAnalyser.fftSize = 128;
        src.connect(localAnalyser);
        localAnalyser.connect(localCtx.destination);
        localFreqData = new Uint8Array(localAnalyser.frequencyBinCount);
    }

    function parseFilenameMeta(filename) {
        const clean = filename.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
        if (clean.includes(' - ')) {
            const [artist, title] = clean.split(' - ', 2);
            return { artist: artist.trim(), title: title.trim() };
        }
        return { artist: 'Local Audio', title: clean };
    }

    async function handleFiles(fileList) {
        const files = Array.from(fileList || []);
        let audioFile = null;
        let lrcFile = null;

        for (const f of files) {
            const low = f.name.toLowerCase();
            if (low.endsWith('.lrc') || low.endsWith('.txt')) lrcFile = f;
            else if (f.type.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(low)) audioFile = f;
        }

        if (audioFile) {
            sourcePref = 'local';
            activeSource = 'local';
            demoAudio.stop();
            updateModeButtons();

            const meta = parseFilenameMeta(audioFile.name);
            localMeta = {
                title: meta.title,
                artist: meta.artist,
                album: 'Local File',
                durationMs: 0,
                trackKey: 'local:' + audioFile.name
            };
            artworkUrl = '';

            if (localAudioEl.src) URL.revokeObjectURL(localAudioEl.src);
            localAudioEl.src = URL.createObjectURL(audioFile);
            ensureLocalAnalyser();
            if (localCtx && localCtx.state === 'suspended') localCtx.resume().catch(() => {});
            await localAudioEl.play().catch(() => {});

            if (!lrcFile) {
                localAudioEl.onloadedmetadata = () => {
                    localMeta.durationMs = (localAudioEl.duration || 0) * 1000;
                    loadLyricsForTrack(localMeta.trackKey, localMeta.title, localMeta.artist, '', localMeta.durationMs);
                };
            }
        }

        if (lrcFile) {
            const text = await lrcFile.text();
            currentRawLrc = text;
            const dur = activeSource === 'local' ? (localAudioEl.duration || 180) * 1000 : 180000;
            currentParsed = window.LrcParser.parseLrc(text, text, dur);
            lyricFetchStatus = currentParsed.isSynced ? `Synced (${lrcFile.name})` : `Plain (${lrcFile.name})`;
        }
    }

    // --- Transport & Button Handlers ---
    function updateModeButtons() {
        btnAuto.classList.toggle('active', sourcePref === 'auto');
        btnDemo.classList.toggle('active', sourcePref === 'demo');
        btnLocalFile.classList.toggle('active', sourcePref === 'local');
    }

    btnAuto.addEventListener('click', () => {
        sourcePref = 'auto';
        activeSource = (live.hasSession && live.title) ? 'live' : 'demo';
        currentTrackKey = '';
        if (activeSource === 'demo') demoAudio.start(demoList[demoIdx].bpm);
        else demoAudio.stop();
        updateModeButtons();
    });

    btnDemo.addEventListener('click', () => {
        sourcePref = 'demo';
        activeSource = 'demo';
        localAudioEl.pause();
        currentTrackKey = '';
        demoAudio.start(demoList[demoIdx].bpm);
        loadLyricsForTrack('demo:' + demoList[demoIdx].id, demoList[demoIdx].title, demoList[demoIdx].artist, demoList[demoIdx].album, demoList[demoIdx].durationMs);
        updateModeButtons();
    });

    btnDemoSound.addEventListener('click', () => {
        const nextMuted = !demoAudio.isMuted;
        demoAudio.setMuted(nextMuted);
        btnDemoSound.textContent = nextMuted ? 'Sound: Off' : 'Sound: On';
        btnDemoSound.classList.toggle('active', !nextMuted);
    });

    btnLocalFile.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', e => handleFiles(e.target.files));

    function togglePlayPause() {
        if (activeSource === 'live') {
            fetch('/api/control?action=toggle', { method: 'POST' }).catch(() => {});
        } else if (activeSource === 'demo') {
            demoPlaying = !demoPlaying;
            demoLastPerf = performance.now();
        } else if (activeSource === 'local') {
            if (localAudioEl.paused) localAudioEl.play().catch(() => {});
            else localAudioEl.pause();
        }
    }

    btnPlay.addEventListener('click', togglePlayPause);
    btnPrev.addEventListener('click', () => {
        if (activeSource === 'live') fetch('/api/control?action=prev', { method: 'POST' }).catch(() => {});
        else if (activeSource === 'demo') switchDemoTrack(demoIdx - 1);
        else if (activeSource === 'local') localAudioEl.currentTime = 0;
    });
    btnNext.addEventListener('click', () => {
        if (activeSource === 'live') fetch('/api/control?action=next', { method: 'POST' }).catch(() => {});
        else if (activeSource === 'demo') switchDemoTrack(demoIdx + 1);
    });

    function seekToPosition(targetMs) {
        const snap = getSnapshotMeta();
        const dur = snap.durationMs > 0 ? snap.durationMs : Math.max(targetMs, 0);
        const clamped = Math.max(0, Math.min(dur, targetMs));
        if (activeSource === 'live') {
            live.basePosMs = clamped;
            live.receivedPerfMs = performance.now();
            fetch('/api/control?action=seek&positionMs=' + Math.round(clamped), { method: 'POST' }).catch(() => {});
        } else if (activeSource === 'demo') {
            demoPosMs = clamped;
            demoLastPerf = performance.now();
        } else if (activeSource === 'local' && localAudioEl.duration) {
            localAudioEl.currentTime = clamped / 1000;
        }
    }

    btnSkipBack.addEventListener('click', () => {
        seekToPosition(getSnapshotMeta().timeMs - 10000);
    });
    btnSkipFwd.addEventListener('click', () => {
        seekToPosition(getSnapshotMeta().timeMs + 10000);
    });

    scrubber.addEventListener('input', () => {
        isScrubbing = true;
        const snap = getSnapshotMeta();
        if (snap.durationMs > 0) {
            const frac = parseFloat(scrubber.value) / 1000;
            lblCurTime.textContent = formatTime(frac * snap.durationMs);
        }
    });
    scrubber.addEventListener('change', () => {
        const snap = getSnapshotMeta();
        const frac = parseFloat(scrubber.value) / 1000;
        if (snap.durationMs > 0) {
            seekToPosition(frac * snap.durationMs);
        }
        isScrubbing = false;
    });

    btnOffMinus5.addEventListener('click', () => setOffset(offsetMs - 500));
    btnOffMinus.addEventListener('click', () => setOffset(offsetMs - 100));
    btnOffPlus.addEventListener('click', () => setOffset(offsetMs + 100));
    btnOffPlus5.addEventListener('click', () => setOffset(offsetMs + 500));
    lblOffset.addEventListener('click', () => setOffset(0));

    btnSyncFirst.addEventListener('click', () => {
        const lines = (currentParsed && currentParsed.lines) ? currentParsed.lines : [];
        const first = lines.find(l => l.text && l.text.trim().length > 0);
        if (!first) return;
        const snap = getSnapshotMeta();
        setOffset(first.timeMs - snap.timeMs);
    });
    btnSyncReset.addEventListener('click', () => setOffset(0));

    btnReveal.addEventListener('click', () => {
        revealIdx = (revealIdx + 1) % REVEAL_MODES.length;
        btnReveal.textContent = REVEAL_MODES[revealIdx].label;
        localStorage.setItem('lyrictv.reveal', String(revealIdx));
    });

    btnFx.addEventListener('click', () => {
        document.body.classList.remove('fx-subtle', 'fx-clean');
        fxIdx = (fxIdx + 1) % FX_LEVELS.length;
        if (FX_LEVELS[fxIdx].cls) document.body.classList.add(FX_LEVELS[fxIdx].cls);
        btnFx.textContent = FX_LEVELS[fxIdx].label;
        localStorage.setItem('lyrictv.fx', String(fxIdx));
    });

    function setGlowIntensity(val) {
        glowIntensity = Math.max(0, Math.min(180, parseInt(val, 10) || 0));
        glowSlider.value = String(glowIntensity);
        lblGlowVal.textContent = glowIntensity + '%';
        localStorage.setItem('lyrictv.glowIntensity', String(glowIntensity));
    }
    glowSlider.addEventListener('input', e => setGlowIntensity(e.target.value));

    function toggleFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
        } else {
            document.exitFullscreen().catch(() => {});
        }
    }

    function updateFullscreenButton() {
        const isFs = !!document.fullscreenElement;
        btnFullscreen.classList.toggle('active', isFs);
        btnFullscreen.innerHTML = isFs ? '&#x2715; Exit Fullscreen' : '&#x26F6; Fullscreen';
    }

    if (btnFavTpl) {
        btnFavTpl.addEventListener('click', () => {
            if (activeTemplate && activeTemplate.id === 'fav-mix') {
                setLeftOpen(true);
            } else if (activeTemplate) {
                toggleFavorite(activeTemplate.id);
            }
        });
    }

    btnFullscreen.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    document.getElementById('stage').addEventListener('dblclick', toggleFullscreen);

    // --- Lyrics Search & Editor Modal ---
    function openLyricsModal() {
        const snap = getSnapshotMeta();
        modalSearchInput.value = [snap.artist, snap.title].filter(Boolean).join(' ');
        modalLrcEditor.value = currentRawLrc || '';
        modalResults.innerHTML = '';
        lyricsModal.classList.add('open');
        if (modalSearchInput.value.trim()) runModalSearch();
    }

    async function runModalSearch() {
        const q = modalSearchInput.value.trim();
        if (!q) return;
        modalResults.innerHTML = '<div style="opacity:0.6;font-size:12px;">Searching LRCLIB...</div>';
        try {
            const resp = await fetch('/api/lyrics/search?q=' + encodeURIComponent(q));
            const list = await resp.json();
            if (!Array.isArray(list) || list.length === 0) {
                modalResults.innerHTML = '<div style="opacity:0.6;font-size:12px;">No matches found. You can paste .LRC lyrics below!</div>';
                return;
            }
            modalResults.innerHTML = '';
            list.slice(0, 12).forEach(item => {
                const hasSync = !!(item.syncedLyrics && item.syncedLyrics.trim());
                const div = document.createElement('div');
                div.className = 'result-item';
                div.innerHTML = `
                    <div>
                        <strong>${item.trackName || 'Unknown'}</strong> &mdash; ${item.artistName || ''}
                        <div style="opacity:0.55;font-size:11px;">${item.albumName || ''}</div>
                    </div>
                    <span class="${hasSync ? 'badge-sync' : 'badge-plain'}">${hasSync ? 'SYNCED' : 'PLAIN'}</span>`;
                div.addEventListener('click', () => {
                    modalLrcEditor.value = item.syncedLyrics || item.plainLyrics || '';
                });
                modalResults.appendChild(div);
            });
        } catch {
            modalResults.innerHTML = '<div style="color:#f87171;font-size:12px;">Search failed.</div>';
        }
    }

    btnLyricsModal.addEventListener('click', openLyricsModal);
    btnCloseModal.addEventListener('click', () => { lyricsModal.classList.remove('open'); syncDrawerVisibility(); });
    btnModalSearch.addEventListener('click', runModalSearch);
    modalSearchInput.addEventListener('keydown', e => { if (e.key === 'Enter') runModalSearch(); });

    btnSaveLrc.addEventListener('click', async () => {
        const text = modalLrcEditor.value.trim();
        const snap = getSnapshotMeta();
        currentRawLrc = text;
        const isLrc = /\[\d{1,3}:\d{2}/.test(text);
        currentParsed = window.LrcParser.parseLrc(isLrc ? text : '', isLrc ? '' : text, snap.durationMs);
        lyricFetchStatus = currentParsed.isSynced ? 'Synced (Custom)' : 'Plain (Custom)';

        if (activeSource === 'live' && snap.title) {
            await fetch('/api/lyrics/custom', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: snap.title,
                    artist: snap.artist,
                    durationSec: Math.round((snap.durationMs || 0) / 1000),
                    syncedLyrics: isLrc ? text : '',
                    plainLyrics: isLrc ? '' : text
                })
            }).catch(() => {});
        }
        lyricsModal.classList.remove('open');
        syncDrawerVisibility();
    });

    // --- Spotify Web API Modal ---
    async function refreshSpotifyStatus() {
        try {
            const r = await fetch('/api/spotify/status', { cache: 'no-store' });
            const s = await r.json();
            if (s.redirectUri) spotifyRedirectUri.textContent = s.redirectUri;
            if (s.clientId && !spotifyClientId.value) spotifyClientId.value = s.clientId;
            spotifyErrorText.textContent = s.error || '';
            btnSpotifyDisconnect.style.display = s.connected ? 'inline-block' : 'none';
            if (s.connected) {
                spotifyStatusText.innerHTML = s.active
                    ? '<strong style="color:#86efac;">Connected &amp; Actively Syncing</strong> via Spotify Web API.'
                    : '<strong style="color:#86efac;">Connected to Spotify API.</strong> Start playing on any Spotify device to sync.';
            } else {
                spotifyStatusText.innerHTML = 'Connect your Spotify account via OAuth 2.0 PKCE for exact <code>progress_ms</code> timing, 640&times;640 cover art, and Spotify Connect support across devices.';
            }
        } catch {}
    }

    btnSpotifyModal.addEventListener('click', () => {
        spotifyModal.classList.add('open');
        refreshSpotifyStatus();
    });
    btnCloseSpotify.addEventListener('click', () => { spotifyModal.classList.remove('open'); syncDrawerVisibility(); });
    btnSpotifyConnect.addEventListener('click', () => {
        const cid = spotifyClientId.value.trim();
        if (!cid) {
            spotifyErrorText.textContent = 'Please paste your Spotify Client ID first.';
            return;
        }
        spotifyErrorText.textContent = '';
        window.open('/api/spotify/login?clientId=' + encodeURIComponent(cid), '_blank', 'width=520,height=680');
        const pollAuth = setInterval(async () => {
            await refreshSpotifyStatus();
            if (!spotifyModal.classList.contains('open') || btnSpotifyDisconnect.style.display !== 'none') {
                clearInterval(pollAuth);
            }
        }, 1500);
    });
    btnSpotifyDisconnect.addEventListener('click', async () => {
        await fetch('/api/spotify/disconnect', { method: 'POST' }).catch(() => {});
        refreshSpotifyStatus();
    });

    async function importLyricsFromSpotify(trackUrl) {
        const query = trackUrl ? ('?url=' + encodeURIComponent(trackUrl.trim())) : '';
        if (spotifyImportStatus) spotifyImportStatus.textContent = 'Importing lyrics from Spotify...';
        if (btnImportSpotify) btnImportSpotify.textContent = 'Importing...';
        try {
            const r = await fetch('/api/spotify/import-lyrics' + query, { cache: 'no-store' });
            const data = await r.json();
            if (data && data.found) {
                if (data.syncedLyrics && data.syncedLyrics.trim()) {
                    currentParsed = window.LrcParser.parseLrc(data.syncedLyrics);
                    lyricFetchStatus = 'Spotify Imported (Synced)';
                } else if (data.plainLyrics && data.plainLyrics.trim()) {
                    const dur = data.durationMs || getSnapshotMeta().durationMs || 180000;
                    const lines = data.plainLyrics.split(/\r?\n/).filter(l => l.trim().length > 0);
                    const step = dur / Math.max(1, lines.length + 1);
                    currentParsed = {
                        isSynced: false,
                        lines: lines.map((txt, idx) => ({ timeMs: Math.round((idx + 0.5) * step), text: txt.trim(), words: null }))
                    };
                    lyricFetchStatus = 'Spotify Imported (Plain)';
                }
                if (modalLrcEditor) modalLrcEditor.value = data.syncedLyrics || data.plainLyrics || '';
                if (data.artworkUrl) {
                    artworkUrl = data.artworkUrl;
                    edgeGlow.extractFromArtwork(artworkUrl);
                }
                const label = (data.importedTitle ? (data.importedTitle + (data.importedArtist ? ' — ' + data.importedArtist : '')) : 'current Spotify track');
                if (spotifyImportStatus) spotifyImportStatus.textContent = 'Imported ' + (data.syncedLyrics ? 'synced' : 'plain') + ' lyrics for ' + label;
            } else {
                const err = (data && data.error) ? data.error : 'No matching lyrics found for that Spotify track.';
                if (spotifyImportStatus) spotifyImportStatus.textContent = err;
            }
        } catch {
            if (spotifyImportStatus) spotifyImportStatus.textContent = 'Spotify import failed. Check server connection.';
        } finally {
            if (btnImportSpotify) btnImportSpotify.innerHTML = '&#8681; Import Spotify Lyrics';
        }
    }

    if (spLinkPill) {
        spLinkPill.addEventListener('click', () => {
            spotifyModal.classList.add('open');
            refreshSpotifyStatus();
        });
    }
    if (btnImportSpotify) {
        btnImportSpotify.addEventListener('click', () => importLyricsFromSpotify(''));
    }
    if (btnSpotifyImportUrl) {
        btnSpotifyImportUrl.addEventListener('click', () => importLyricsFromSpotify(spotifyTrackUrl ? spotifyTrackUrl.value : ''));
    }

    // --- Drag & Drop ---
    window.addEventListener('dragover', e => {
        e.preventDefault();
        dropOverlay.classList.add('visible');
    });
    window.addEventListener('dragleave', e => {
        if (e.relatedTarget === null) dropOverlay.classList.remove('visible');
    });
    window.addEventListener('drop', e => {
        e.preventDefault();
        dropOverlay.classList.remove('visible');
        if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });

    // --- Edge-Triggered Liquid Glass Drawers & Optical Pointer Reflections ---
    let leftOpen = true;
    let rightOpen = true;
    let leftHideTimer = null;
    let rightHideTimer = null;
    let bootHoldUntil = performance.now() + 1800;

    function syncDrawerVisibility() {
        const modalOpen = lyricsModal.classList.contains('open') || spotifyModal.classList.contains('open');
        const showLeft = uiForceHidden ? false : (leftOpen || modalOpen);
        const showRight = uiForceHidden ? false : (rightOpen || modalOpen);
        const showTop = showLeft || showRight;

        if (leftDrawer) leftDrawer.classList.toggle('hidden', !showLeft);
        if (rightDrawer) rightDrawer.classList.toggle('hidden', !showRight);
        if (topPill) topPill.classList.toggle('hidden', !showTop);
        if (edgeHintLeft) edgeHintLeft.classList.toggle('visible', !showLeft);
        if (edgeHintRight) edgeHintRight.classList.toggle('visible', !showRight);
    }

    function setLeftOpen(open, immediate) {
        clearTimeout(leftHideTimer);
        if (open) {
            leftOpen = true;
            syncDrawerVisibility();
        } else {
            leftHideTimer = setTimeout(() => {
                if (performance.now() < bootHoldUntil || (leftDrawer && leftDrawer.matches(':hover'))) return;
                leftOpen = false;
                syncDrawerVisibility();
            }, immediate ? 0 : 120);
        }
    }

    function setRightOpen(open, immediate) {
        clearTimeout(rightHideTimer);
        if (open) {
            rightOpen = true;
            syncDrawerVisibility();
        } else {
            rightHideTimer = setTimeout(() => {
                if (performance.now() < bootHoldUntil || (rightDrawer && rightDrawer.matches(':hover'))) return;
                rightOpen = false;
                syncDrawerVisibility();
            }, immediate ? 0 : 120);
        }
    }

    function updateGlassReflection(drawer, e) {
        if (!drawer) return;
        const sheen = drawer.querySelector('.drawer-sheen');
        if (!sheen) return;
        const r = drawer.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const px = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100));
        const py = Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100));
        sheen.style.setProperty('--mx', px.toFixed(1) + '%');
        sheen.style.setProperty('--my', py.toFixed(1) + '%');
    }

    window.addEventListener('pointermove', e => {
        if (uiForceHidden) return;
        const edgeZone = 48;
        const nearLeft = e.clientX <= edgeZone || (leftDrawer && leftDrawer.contains(e.target));
        const nearRight = e.clientX >= (window.innerWidth - edgeZone) || (rightDrawer && rightDrawer.contains(e.target));

        if (nearLeft) setLeftOpen(true);
        else if (performance.now() >= bootHoldUntil) setLeftOpen(false);

        if (nearRight) setRightOpen(true);
        else if (performance.now() >= bootHoldUntil) setRightOpen(false);

        if (leftDrawer && leftDrawer.contains(e.target)) updateGlassReflection(leftDrawer, e);
        if (rightDrawer && rightDrawer.contains(e.target)) updateGlassReflection(rightDrawer, e);
    });

    if (leftDrawer) {
        leftDrawer.addEventListener('pointerenter', () => { if (!uiForceHidden) setLeftOpen(true); });
        leftDrawer.addEventListener('pointerleave', () => { if (!uiForceHidden) { bootHoldUntil = 0; setLeftOpen(false); } });
    }
    if (rightDrawer) {
        rightDrawer.addEventListener('pointerenter', () => { if (!uiForceHidden) setRightOpen(true); });
        rightDrawer.addEventListener('pointerleave', () => { if (!uiForceHidden) { bootHoldUntil = 0; setRightOpen(false); } });
    }
    document.addEventListener('mouseleave', () => {
        if (!uiForceHidden) {
            bootHoldUntil = 0;
            setLeftOpen(false);
            setRightOpen(false);
        }
    });

    // Show briefly on boot so user sees the drawers, then glide back to sides
    syncDrawerVisibility();
    setTimeout(() => {
        if (leftDrawer && !leftDrawer.matches(':hover')) leftOpen = false;
        if (rightDrawer && !rightDrawer.matches(':hover')) rightOpen = false;
        syncDrawerVisibility();
    }, 1850);

    window.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

        if ((e.key >= '0' && e.key <= '9') || e.key === '-' || e.key === '=' || e.key.toLowerCase() === 'k') {
            const t = templates.find(x => x.hotkey === e.key.toLowerCase());
            if (t) selectTemplate(t.id);
        } else if (e.key === 'ArrowRight') {
            const idx = templates.indexOf(activeTemplate);
            selectTemplate(templates[(idx + 1) % templates.length].id);
        } else if (e.key === 'ArrowLeft') {
            const idx = templates.indexOf(activeTemplate);
            selectTemplate(templates[(idx - 1 + templates.length) % templates.length].id);
        } else if (e.key === ' ') {
            e.preventDefault();
            togglePlayPause();
        } else if (e.key.toLowerCase() === 'f') {
            btnFullscreen.click();
        } else if (e.key.toLowerCase() === 'h') {
            if (leftOpen && rightOpen && !uiForceHidden) {
                uiForceHidden = true;
                leftOpen = false;
                rightOpen = false;
            } else {
                uiForceHidden = false;
                bootHoldUntil = performance.now() + 9999999; // Pin open until H pressed again
                leftOpen = true;
                rightOpen = true;
            }
            syncDrawerVisibility();
        } else if (e.key === '[') {
            setOffset(offsetMs - 100);
        } else if (e.key === ']') {
            setOffset(offsetMs + 100);
        }
    });

    // --- Snapshot Getter & 60fps Animation Loop ---
    function getSnapshotMeta() {
        const now = performance.now();
        if (activeSource === 'live') {
            let pos = live.basePosMs;
            if (live.status === 'Playing') {
                pos += (now - live.receivedPerfMs) * (live.playbackRate || 1.0);
                if (live.durationMs > 0 && pos > live.durationMs) pos = live.durationMs;
            }
            return {
                title: live.title,
                artist: live.artist,
                album: live.album,
                playing: live.status === 'Playing',
                timeMs: pos,
                durationMs: live.durationMs,
                spectrum: live.spectrum,
                peak: live.peak,
                app: live.sourceApp
            };
        }

        if (activeSource === 'local') {
            const playing = !localAudioEl.paused && !localAudioEl.ended;
            if (localAnalyser && playing) {
                localAnalyser.getByteFrequencyData(localFreqData);
                for (let i = 0; i < 24; i++) {
                    localSpectrum[i] = localFreqData[Math.min(localFreqData.length - 1, Math.floor(i * 1.4))] / 255;
                }
            } else {
                for (let i = 0; i < 24; i++) localSpectrum[i] *= 0.85;
            }
            const peak = localSpectrum.reduce((a, b) => Math.max(a, b), 0);
            return {
                title: localMeta.title,
                artist: localMeta.artist,
                album: localMeta.album,
                playing,
                timeMs: (localAudioEl.currentTime || 0) * 1000,
                durationMs: (localAudioEl.duration || 0) * 1000,
                spectrum: localSpectrum,
                peak,
                app: 'Local File'
            };
        }

        // Demo mode
        const d = demoList[demoIdx];
        const dt = now - demoLastPerf;
        demoLastPerf = now;
        if (demoPlaying) {
            demoPosMs += dt;
            if (demoPosMs >= d.durationMs) {
                switchDemoTrack(demoIdx + 1);
            }
        }
        demoAudio.getSpectrum(demoSpectrum, demoPosMs, demoPlaying);
        const peak = demoSpectrum.reduce((a, b) => Math.max(a, b), 0);
        return {
            title: d.title,
            artist: d.artist,
            album: d.album,
            playing: demoPlaying,
            timeMs: demoPosMs,
            durationMs: d.durationMs,
            spectrum: demoSpectrum,
            peak,
            app: 'Demo'
        };
    }

    function frame() {
        const snap = getSnapshotMeta();
        const lyricPosMs = Math.max(0, snap.timeMs + offsetMs);
        const lyricState = window.LrcParser.getActiveState(currentParsed, lyricPosMs, snap.durationMs);

        // Update Top Pill & Scrubber
        statusDot.className = 'status-dot ' + activeSource;
        if (activeSource === 'live') {
            const appName = snap.app ? snap.app.split('!')[0].replace(/\.exe$/i, '') : 'Windows Media';
            sourceLabel.textContent = `LIVE • ${appName}`;
        } else if (activeSource === 'local') {
            sourceLabel.textContent = 'LOCAL AUDIO';
        } else {
            sourceLabel.textContent = 'DEMO MODE (Play Spotify/YouTube to auto-sync)';
        }
        lyricStatusLabel.textContent = lyricFetchStatus;

        if (!isScrubbing) {
            lblCurTime.textContent = formatTime(snap.timeMs);
            if (snap.durationMs > 0) {
                scrubber.value = Math.round((snap.timeMs / snap.durationMs) * 1000);
            }
        }
        lblDurTime.textContent = formatTime(snap.durationMs);

        if (spMiniTitle) spMiniTitle.textContent = snap.title || 'No Track';
        if (spMiniArtist) spMiniArtist.textContent = snap.artist || 'Spotify Linked Player';
        if (spMiniArt && artworkUrl !== lastCardArtUrl) {
            lastCardArtUrl = artworkUrl;
            if (artworkUrl) {
                spMiniArt.style.backgroundImage = `url("${artworkUrl}")`;
                spMiniArt.textContent = '';
            } else {
                spMiniArt.style.backgroundImage = '';
                spMiniArt.textContent = '♫';
            }
        }

        // Render music-reactive album edge glow
        edgeGlow.render(snap.spectrum, snap.peak, snap.playing, glowIntensity / 100);

        // Render active template
        activeTemplate.update({
            timeMs: snap.timeMs,
            durationMs: snap.durationMs,
            playing: snap.playing,
            title: snap.title,
            artist: snap.artist,
            album: snap.album,
            lyricState,
            isUnsynced: !currentParsed.isSynced && (currentParsed.lines || []).length > 0,
            revealMode: REVEAL_MODES[revealIdx].id,
            spectrum: snap.spectrum,
            peak: snap.peak,
            artworkUrl,
            palette: edgeGlow.getPalette(),
            favoriteIds: favoriteIds.slice(),
            onSubTemplateChange: (subId) => syncBodyThemeClass(subId),
            bgCanvas,
            bgCtx
        });

        requestAnimationFrame(frame);
    }

    // Boot
    buildTemplateStrip();
    const urlTpl = new URLSearchParams(window.location.search).get('template');
    const savedTpl = urlTpl || localStorage.getItem('lyrictv.template') || templates[0].id;
    selectTemplate(savedTpl);

    const savedReveal = parseInt(localStorage.getItem('lyrictv.reveal') || '0', 10);
    if (!isNaN(savedReveal) && REVEAL_MODES[savedReveal]) {
        revealIdx = savedReveal;
        btnReveal.textContent = REVEAL_MODES[revealIdx].label;
    }

    const savedFx = parseInt(localStorage.getItem('lyrictv.fx') || '0', 10);
    if (!isNaN(savedFx) && FX_LEVELS[savedFx]) {
        fxIdx = savedFx;
        if (FX_LEVELS[fxIdx].cls) document.body.classList.add(FX_LEVELS[fxIdx].cls);
        btnFx.textContent = FX_LEVELS[fxIdx].label;
    }

    const savedGlow = localStorage.getItem('lyrictv.glowIntensity');
    setGlowIntensity(savedGlow !== null ? savedGlow : 100);

    // Boot Loading Screen Orchestrator ("Lyric TV" by "Ren")
    async function runBootSequence() {
        const setBoot = (pct, text) => {
            if (bootProgressBar) bootProgressBar.style.width = pct + '%';
            if (bootStatus) bootStatus.textContent = text;
        };
        const waitMs = ms => new Promise(res => setTimeout(res, ms));
        const bootStart = performance.now();

        try {
            setBoot(22, 'Loading typography & visual shaders...');
            await Promise.race([
                (document.fonts && document.fonts.ready) ? document.fonts.ready : waitMs(150),
                waitMs(1500)
            ]);

            setBoot(52, 'Connecting Spotify & media bridge...');
            await Promise.race([
                Promise.all([pollBackend(), refreshSpotifyStatus()]),
                waitMs(1800)
            ]);

            setBoot(84, 'Syncing lyrics & album palette...');
            const initPromise = activeSource === 'live'
                ? waitMs(220)
                : loadLyricsForTrack('demo:' + demoList[0].id, demoList[0].title, demoList[0].artist, demoList[0].album, demoList[0].durationMs);
            await Promise.race([initPromise, waitMs(1800)]);

            setBoot(100, 'Ready');
            const elapsed = performance.now() - bootStart;
            const minShowcase = 950;
            if (elapsed < minShowcase) await waitMs(minShowcase - elapsed);
        } catch {}

        if (bootLoader) {
            bootLoader.classList.add('done');
            setTimeout(() => { bootLoader.style.display = 'none'; }, 620);
        }
    }

    // Initialize Demo Track 1 right away so stage is ready behind boot loader
    demoAudio.start(demoList[0].bpm);
    loadLyricsForTrack('demo:' + demoList[0].id, demoList[0].title, demoList[0].artist, demoList[0].album, demoList[0].durationMs);
    requestAnimationFrame(frame);
    runBootSequence();
})();