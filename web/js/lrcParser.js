(function (global) {
    'use strict';

    const LINE_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const WORD_TAG_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
    const OFFSET_RE = /\[offset:\s*([+-]?\d+)\]/i;

    function parseTimestamp(minStr, secStr, fracStr) {
        const mins = parseInt(minStr, 10) || 0;
        const secs = parseInt(secStr, 10) || 0;
        let ms = 0;
        if (fracStr) {
            if (fracStr.length === 1) ms = parseInt(fracStr, 10) * 100;
            else if (fracStr.length === 2) ms = parseInt(fracStr, 10) * 10;
            else ms = parseInt(fracStr.slice(0, 3), 10);
        }
        return (mins * 60 + secs) * 1000 + ms;
    }

    function parseLrc(syncedText, plainText, durationMs) {
        if (syncedText && syncedText.trim().length > 0) {
            let globalOffset = 0;
            const offMatch = syncedText.match(OFFSET_RE);
            if (offMatch) globalOffset = parseInt(offMatch[1], 10) || 0;

            const rawLines = syncedText.split(/\r?\n/);
            const entries = [];

            for (const raw of rawLines) {
                const tags = [];
                LINE_TAG_RE.lastIndex = 0;
                let m;
                while ((m = LINE_TAG_RE.exec(raw)) !== null) {
                    tags.push(parseTimestamp(m[1], m[2], m[3]));
                }
                if (tags.length === 0) continue;

                const remainder = raw.replace(LINE_TAG_RE, '').trim();
                // Parse optional enhanced <mm:ss.xx> word tags
                let words = null;
                let cleanText = remainder;
                if (remainder.includes('<')) {
                    const wList = [];
                    WORD_TAG_RE.lastIndex = 0;
                    let wm;
                    while ((wm = WORD_TAG_RE.exec(remainder)) !== null) {
                        const wt = parseTimestamp(wm[1], wm[2], wm[3]) + globalOffset;
                        wList.push({ timeMs: Math.max(0, wt), text: wm[4] });
                    }
                    if (wList.length > 0) {
                        words = wList;
                        cleanText = wList.map(w => w.text).join('').trim();
                    }
                }

                for (const t of tags) {
                    entries.push({
                        timeMs: Math.max(0, t + globalOffset),
                        text: cleanText,
                        words: words
                    });
                }
            }

            entries.sort((a, b) => a.timeMs - b.timeMs);

            // Collapse duplicate empty instrumental breaks & compute endTimeMs
            const cleaned = [];
            for (let i = 0; i < entries.length; i++) {
                const cur = entries[i];
                if (i > 0 && cur.text === '' && cleaned[cleaned.length - 1].text === '') continue;
                cleaned.push(cur);
            }

            return {
                isSynced: true,
                lines: cleaned,
                flatWords: buildFlatWords(cleaned, durationMs)
            };
        }

        if (plainText && plainText.trim().length > 0) {
            const raw = plainText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const total = durationMs > 15000 ? durationMs : Math.max(60000, raw.length * 4200);
            const startPad = total * 0.05;
            const span = total * 0.88;
            const step = raw.length > 0 ? span / raw.length : 4000;
            const lines = raw.map((text, idx) => ({
                timeMs: Math.round(startPad + idx * step),
                text,
                words: null
            }));
            return {
                isSynced: false,
                lines,
                flatWords: buildFlatWords(lines, total)
            };
        }

        return { isSynced: false, lines: [], flatWords: [] };
    }

    function buildFlatWords(lines, durationMs) {
        const flat = [];
        for (let i = 0; i < lines.length; i++) {
            const cur = lines[i];
            const next = lines[i + 1] || null;
            const gapMs = next
                ? Math.max(250, next.timeMs - cur.timeMs)
                : Math.max(1800, (durationMs > cur.timeMs ? durationMs - cur.timeMs : 3500));

            if (cur.words && cur.words.length > 0) {
                for (const w of cur.words) {
                    const tok = (w.text || '').trim();
                    if (!tok) continue;
                    flat.push({ timeMs: w.timeMs, word: tok, lineIdx: i });
                }
                continue;
            }

            const tokens = (cur.text || '').trim().split(/\s+/).filter(Boolean);
            if (tokens.length === 0) continue;

            // Distribute words across singing span of the line, weighted slightly by word length
            const singSpan = Math.min(gapMs * 0.88, Math.max(tokens.length * 240, Math.min(gapMs * 0.88, tokens.length * 480)));
            const weights = tokens.map(t => 0.6 + Math.min(12, t.length) * 0.14);
            const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
            let acc = 0;
            for (let k = 0; k < tokens.length; k++) {
                const startMs = cur.timeMs + (acc / totalWeight) * singSpan;
                flat.push({ timeMs: Math.round(startMs), word: tokens[k], lineIdx: i });
                acc += weights[k];
            }
        }
        return flat;
    }

    function getActiveState(parsed, positionMs, durationMs) {
        const lines = parsed.lines || [];
        const flatWords = parsed.flatWords || [];
        if (lines.length === 0) {
            return {
                index: -1,
                prevText: '',
                activeText: '',
                revealedText: '',
                nextText: '',
                lineProgress: 0,
                charCount: 0,
                wordIndex: -1,
                activeWord: '',
                flatWords: [],
                isInstrumental: false
            };
        }

        let wordIndex = -1;
        for (let w = 0; w < flatWords.length; w++) {
            if (positionMs >= flatWords[w].timeMs) wordIndex = w;
            else break;
        }
        const curWordObj = (wordIndex >= 0 && flatWords[wordIndex]) ? flatWords[wordIndex] : null;
        const nextWordObj = (wordIndex >= 0 && flatWords[wordIndex + 1]) ? flatWords[wordIndex + 1] : null;
        const activeWord = curWordObj ? curWordObj.word : '';
        const wordElapsedMs = curWordObj ? Math.max(0, positionMs - curWordObj.timeMs) : 0;
        const wordGapMs = curWordObj
            ? (nextWordObj ? Math.max(180, nextWordObj.timeMs - curWordObj.timeMs) : 1200)
            : 600;

        let idx = -1;
        for (let i = 0; i < lines.length; i++) {
            if (positionMs >= lines[i].timeMs) idx = i;
            else break;
        }

        if (idx === -1) {
            return {
                index: -1,
                prevText: '',
                activeText: '',
                revealedText: '',
                nextText: lines[0] ? lines[0].text : '',
                lineProgress: 0,
                charCount: 0,
                wordIndex,
                activeWord,
                flatWords,
                isInstrumental: true
            };
        }

        const cur = lines[idx];
        const next = lines[idx + 1] || null;
        const prev = lines[idx - 1] || null;

        const gapMs = next
            ? Math.max(400, next.timeMs - cur.timeMs)
            : Math.max(2500, (durationMs > cur.timeMs ? durationMs - cur.timeMs : 4500));

        // Typing window finishes swiftly (~22ms/char, max ~680ms) so lyrics never feel behind the vocals
        const textLen = Math.max(1, cur.text.length);
        const typingWindowMs = Math.min(gapMs * 0.38, Math.min(680, Math.max(220, textLen * 22)));
        const karaokeWindowMs = Math.min(gapMs * 0.88, Math.max(650, textLen * 48));

        let rawProg = Math.max(0, Math.min(1, (positionMs - cur.timeMs) / Math.max(120, typingWindowMs)));
        let karaokeProg = Math.max(0, Math.min(1, (positionMs - cur.timeMs) / Math.max(150, karaokeWindowMs)));
        let revealedText = cur.text;
        let charCount = textLen;

        if (cur.words && cur.words.length > 0) {
            let built = '';
            for (let w = 0; w < cur.words.length; w++) {
                const word = cur.words[w];
                const nextWord = cur.words[w + 1];
                if (positionMs >= word.timeMs) {
                    if (!nextWord || positionMs >= nextWord.timeMs) {
                        built += word.text;
                    } else {
                        const wp = Math.max(0, Math.min(1, (positionMs - word.timeMs) / Math.max(80, nextWord.timeMs - word.timeMs)));
                        const wc = Math.max(1, Math.ceil(word.text.length * wp));
                        built += word.text.slice(0, wc);
                    }
                }
            }
            revealedText = built;
            charCount = built.length;
        } else {
            charCount = cur.text.length === 0 ? 0 : Math.max(1, Math.round(rawProg * cur.text.length));
            revealedText = cur.text.slice(0, charCount);
        }

        const karaokeCharCount = (cur.words && cur.words.length > 0)
            ? charCount
            : (cur.text.length === 0 ? 0 : Math.max(1, Math.round(karaokeProg * cur.text.length)));

        return {
            index: idx,
            prevText: prev ? prev.text : '',
            activeText: cur.text,
            revealedText,
            nextText: next ? next.text : '',
            lineProgress: rawProg,
            fullProgress: Math.max(0, Math.min(1, (positionMs - cur.timeMs) / gapMs)),
            charCount,
            karaokeCharCount,
            wordIndex,
            activeWord,
            wordElapsedMs,
            wordGapMs,
            flatWords,
            isInstrumental: cur.text.trim() === ''
        };
    }

    global.LrcParser = { parseLrc, getActiveState };
})(window);
