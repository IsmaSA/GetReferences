/**
 * Citation Extractor — core engine (runs entirely in the browser; also loads in Node for tests).
 *
 * Finds author–year in-text citations, e.g.
 *   (Seebens et al., 2017; Pyšek et al. 2020)   Haubrock et al. (2021)
 *   Diagne et al. (2021a, b)   Soto and Haubrock (2023)   (European Commission, 2014)
 *   Cuthbert, Diagne and Courchamp (2022)   (see García-Berthou & Moyle, 2005 for a review)
 * and normalises them to one style ("Surname, 2020", "A & B, 2020", "Surname et al., 2020")
 * so that the same work cited in different ways is counted once.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.CiteX = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // -------------------------------------------------------------------------
    // Building blocks
    // -------------------------------------------------------------------------
    const PARTICLE = "(?:(?:[Vv]an|[Vv]on|[Dd]e|[Dd]er|[Dd]en|[Dd]el|[Dd]ella|[Dd]a|[Dd]i|[Dd]u|[Ll]e|[Ll]a|[Dd]os|[Dd]as|[Dd]o|[Tt]en|[Tt]er|[Zz]u)\\s+)";
    const SURNAME = "(?:[dD]['’])?\\p{Lu}[\\p{L}\\p{M}'’\\-]*[\\p{L}\\p{M}]";
    const NAME = `${PARTICLE}*${SURNAME}`;
    const YEAR = "(?:1[89]|20)\\d{2}[a-z]?";
    const YEAR_OR_PRESS = `(?:${YEAR}|in\\s+press|n\\.\\s?d\\.)`;
    // "2021a, b", "1986, 2002", "2010, in press"
    const YEARS = `${YEAR_OR_PRESS}(?:\\s*,\\s*(?:${YEAR_OR_PRESS}|[a-z](?![\\p{L}\\d.])))*`;
    const AUTHORS = `${NAME}(?:\\s+et\\s+al\\.?(?:['’]s)?|(?:\\s*,\\s*${NAME}){0,6}\\s*,?\\s*(?:and|&)\\s*${NAME})?`;
    const AUTHORS_MULTI = `${NAME}(?:\\s+et\\s+al\\.?|(?:\\s*,\\s*${NAME}){0,6}\\s*,?\\s*(?:and|&)\\s*${NAME})`;
    const PAGES = "(?:\\s*[,:]\\s*(?:pp?\\.\\s*)?[\\divxlc]+(?:\\s*[–-]\\s*[\\divxlc]+)?)?";

    // Narrative: Smith (2010) · Smith et al. (2010a, b) · Soto and Haubrock (2023, p. 4)
    const RE_NARRATIVE = new RegExp(`(${AUTHORS})\\s*[(\\[]\\s*(${YEARS})${PAGES}\\s*[)\\]]`, 'gu');
    // Bare, outside brackets — only multi-author forms to avoid "in Spain 2019": Smith et al., 2010 · Smith & Jones 2008
    const RE_BARE = new RegExp(`(${AUTHORS_MULTI})\\s*,?\\s+(${YEARS})(?![\\d\\p{L}])`, 'gu');
    // Inside a bracket group: "<author text>, <years>"
    const RE_PART = new RegExp(`^(.+?)[\\s,]+(${YEARS})(?![\\d\\p{L}])${PAGES}`, 'u');
    const RE_YEAR_ANY = new RegExp(YEAR_OR_PRESS, 'u');
    const RE_STARTS_LIKE_NAME = new RegExp(`^${PARTICLE}*(?:[dD]['’])?\\p{Lu}`, 'u');

    // Leading words inside brackets that are not part of the author
    const RE_LEAD = /^(?:e\.\s?g\.|i\.\s?e\.|see\s+also|see|cf\.|but\s+see|reviewed\s+in|reviewed\s+by|review(?:ed)?\s+in|for\s+(?:a\s+)?reviews?,?\s+see|as\s+in|as\s+per|modified\s+from|adapted\s+from|data\s+from|following|after|from|in|by|and|also|especially|sensu)(?=[\s,:]|$)\s*[,:]?\s*/i;

    // First words that look like names but are not authors
    const STOP = new Set(`table tables fig figs figure figures appendix supplementary suppl eq equation section chapter
        spring summer autumn fall winter january february march april may june july august september october november december
        jan feb mar apr jun jul aug sep sept oct nov dec in on at since from during between before after until by the a an
        this that these those year years period data dataset study studies model models version software release accessed
        retrieved updated period ca circa approx about around total mean median n sd se ci pre post late early mid
        north south east west central northern southern eastern western cohort phase stage experiment
        monday tuesday wednesday thursday friday saturday sunday`.split(/\s+/));

    // Abbreviations that should NOT end a sentence
    const ABBR = new Set(['al', 'e.g', 'i.e', 'eg', 'ie', 'cf', 'fig', 'figs', 'eq', 'eqs', 'no', 'nos', 'vol', 'vols', 'pp',
        'p', 'ca', 'approx', 'dr', 'mr', 'mrs', 'ms', 'prof', 'vs', 'sp', 'spp', 'ssp', 'subsp', 'var', 'tab', 'suppl', 'st',
        'jr', 'sr', 'inc', 'ltd', 'co', 'ed', 'eds', 'resp', 'c', 'n.d', 'u.s', 'u.k', 'e.u', 'sect', 'ch', 'pl', 'ref', 'refs']);

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------
    const foldKey = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const clean = s => s.replace(/\s+/g, ' ').replace(/^[\s,;:]+|[\s,;:]+$/g, '');
    const stripPossessive = s => s.replace(/['’]s$/u, '');

    function firstWord(s) {
        return s.replace(new RegExp(`^${PARTICLE}*`, 'u'), '').split(/[\s,]+/)[0].replace(/['’]s$/, '').toLowerCase();
    }

    /** "1993a, b" → ["1993a","1993b"]; "1986, 2002" → ["1986","2002"]. */
    function expandYears(str) {
        const out = [];
        let last = null;
        for (let piece of str.split(',')) {
            piece = piece.trim();
            if (!piece) continue;
            if (/^in\s+press$/i.test(piece)) { out.push('in press'); continue; }
            if (/^n\.\s?d\.$/i.test(piece)) { out.push('n.d.'); continue; }
            const m = piece.match(/^((?:1[89]|20)\d{2})([a-z]?)$/);
            if (m) { last = m[1]; out.push(m[1] + m[2]); continue; }
            if (/^[a-z]$/.test(piece) && last) out.push(last + piece);
        }
        return out;
    }

    /** Normalise an author string to "A", "A & B" or "A et al.". Returns null if it does not look like an author. */
    function normaliseAuthors(raw) {
        let a = clean(raw).replace(/\s*,?\s*$/, '');
        if (!a || /\d/.test(a) || /[=<>%+@#/\\[\]{}|]/.test(a)) return null;
        if (!RE_STARTS_LIKE_NAME.test(a)) return null;
        if (STOP.has(firstWord(a))) return null;
        if (a.split(/\s+/).length > 9 || a.length > 90) return null;

        const etal = a.match(/^(.*?)\s*,?\s+et\s+al\.?(?:['’]s)?$/u);
        if (etal) {
            const first = clean(etal[1]).split(/\s*,\s*/)[0];
            return stripPossessive(first) + ' et al.';
        }
        const parts = a.split(/\s*,\s*(?:(?:&|and)\s+)?|\s+(?:&|and)\s+/u).map(clean).filter(Boolean);
        if (parts.some(p => !RE_STARTS_LIKE_NAME.test(p))) return null;
        if (parts.length === 1) return stripPossessive(parts[0]);      // single author or organisation
        if (parts.length === 2) return `${parts[0]} & ${stripPossessive(parts[1])}`;
        return parts[0] + ' et al.';                                    // 3+ authors → first author et al.
    }

    function makeCitations(authorRaw, yearsRaw) {
        const authors = normaliseAuthors(authorRaw);
        if (!authors) return [];
        return expandYears(yearsRaw).map(y => {
            const label = `${authors}, ${y}`;
            const yNum = parseInt(y, 10);
            return {
                key: foldKey(label),
                label,
                firstAuthor: authors.replace(/ et al\.$/, '').split(' & ')[0],
                year: isNaN(yNum) ? null : yNum,
                yearLabel: y,
            };
        });
    }

    // -------------------------------------------------------------------------
    // Sentence splitting (bracket-aware, knows scientific abbreviations)
    // -------------------------------------------------------------------------
    function splitSentences(text) {
        text = text.replace(/[ \t ]+/g, ' ');
        const sentences = [];
        let depth = 0, start = 0;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (ch === '(' || ch === '[') depth++;
            else if ((ch === ')' || ch === ']') && depth > 0) depth--;
            else if (ch === '\n' && text[i + 1] === '\n') {           // paragraph break always ends a sentence
                push(i); start = i + 1; depth = 0; continue;
            }
            if (depth > 0 || !'.!?'.includes(ch)) continue;
            const after = text.slice(i + 1, i + 4);
            if (!/^["”’)\]]?\s+["“‘(\[]?[\p{Lu}\d]/u.test(after + text.slice(i + 4, i + 8))) continue;
            if (ch === '.') {
                const before = text.slice(Math.max(0, i - 12), i).match(/([\p{L}.]+)$/u);
                const word = before ? before[1].toLowerCase() : '';
                if (ABBR.has(word)) continue;
                if (/^\p{Lu}$/u.test(before ? before[1] : '')) continue;   // initials: "J. Smith"
            }
            push(i + 1); start = i + 1;
        }
        push(text.length);
        return sentences;

        function push(end) {
            const s = text.slice(start, end).replace(/\s+/g, ' ').trim();
            if (s) sentences.push(s);
        }
    }

    // -------------------------------------------------------------------------
    // Extraction from one sentence
    // -------------------------------------------------------------------------
    function extractFromSentence(sentence) {
        const found = [];
        let masked = sentence;

        // 1) Bracket groups: (A, 2010; B et al. 2012a, b; see C & D, 2005)
        const RE_BRACKET = /\(([^()]{1,800})\)/g;
        let m;
        while ((m = RE_BRACKET.exec(sentence))) {
            const inner = m[1];
            if (!RE_YEAR_ANY.test(inner)) continue;
            let hit = false;
            for (let part of inner.split(';')) {
                part = clean(part);
                // A part can hold several "Author, year" chunks separated by commas
                while (part) {
                    part = part.replace(RE_LEAD, '');
                    const pm = part.match(RE_PART);
                    if (!pm) break;
                    const cites = makeCitations(pm[1], pm[2]);
                    if (cites.length) { found.push(...cites); hit = true; }
                    part = part.slice(pm[0].length).replace(/^[\s,]+/, '');
                    if (!cites.length) break;
                }
            }
            if (hit) masked = masked.slice(0, m.index) + ' '.repeat(m[0].length) + masked.slice(m.index + m[0].length);
        }

        // 2) Narrative: Author (year)
        RE_NARRATIVE.lastIndex = 0;
        while ((m = RE_NARRATIVE.exec(masked))) {
            found.push(...makeCitations(m[1], m[2]));
            masked = masked.slice(0, m.index) + ' '.repeat(m[0].length) + masked.slice(m.index + m[0].length);
            RE_NARRATIVE.lastIndex = m.index + m[0].length;
        }

        // 3) Bare multi-author outside brackets: Smith et al., 2010
        RE_BARE.lastIndex = 0;
        while ((m = RE_BARE.exec(masked))) found.push(...makeCitations(m[1], m[2]));

        return found;
    }

    // -------------------------------------------------------------------------
    // Reference-list removal & keyword matching
    // -------------------------------------------------------------------------
    const RE_REF_HEADING = /^\s*(?:\d+\.?\s*)?(?:references(?:\s+cited)?|literature\s+cited|cited\s+literature|bibliography|works\s+cited|reference\s+list)\s*:?\s*$/i;

    /** Drop everything from the LAST "References" heading onwards (so a heading in a TOC does not cut the whole paper). */
    function stripReferenceSection(paragraphs) {
        let cut = -1;
        paragraphs.forEach((p, i) => { if (RE_REF_HEADING.test(p)) cut = i; });
        return {
            body: cut >= 0 ? paragraphs.slice(0, cut) : paragraphs,
            refs: cut >= 0 ? paragraphs.slice(cut + 1) : [],
            removed: cut >= 0 ? paragraphs.length - cut : 0,
        };
    }

    // -------------------------------------------------------------------------
    // Reference list: parse entries and match in-text citations to them
    // -------------------------------------------------------------------------
    // A new entry starts after a full stop with "Surname, A." / "Surname AB" / "Surname, A.B." / "Organisation (2014)"
    const RE_ENTRY_START = new RegExp(`(?<=[.\\]])\\s+(?=${PARTICLE}*${SURNAME},?\\s+(?:\\p{Lu}\\.|\\p{Lu}{1,3}[\\s,.(]))`, 'gu');
    const RE_REF_YEAR = /(?<![\d])((?:1[89]|20)\d{2})([a-z]?)(?![\d])/;

    /** Reference-list paragraphs → one string per entry (also splits entries that were run together in plain text). */
    function splitReferenceEntries(paragraphs) {
        const out = [];
        for (const p of paragraphs) {
            if (!p || p.length < 15) continue;
            // split paragraphs that hold several entries, but only if every piece looks like a reference
            let parts = p.split(RE_ENTRY_START);
            if (parts.length > 1 && !parts.every(x => RE_REF_YEAR.test(x) && x.length >= 40)) parts = [p];
            for (let e of parts) {
                e = e.replace(/^\s*(?:\[\d+\]|\d+\.)\s*/, '').trim();
                if (e.length >= 15 && RE_REF_YEAR.test(e)) out.push(e);
            }
        }
        return out;
    }

    function parseReference(text, index) {
        const ym = text.match(RE_REF_YEAR);
        const head = ym ? text.slice(0, ym.index) : text.slice(0, 120);
        return {
            index, text,
            key: foldKey(text.slice(0, 80)),
            headKey: foldKey(head),
            year: ym ? parseInt(ym[1], 10) : null,
            suffix: ym ? ym[2] : '',
        };
    }

    /**
     * Attach the matching reference-list entry to each citation.
     * citation.ref = { status: 'found'|'ambiguous'|'missing', entries: [...] }; returns entries never cited.
     */
    function matchReferences(citations, refParagraphs) {
        const entries = splitReferenceEntries(refParagraphs).map(parseReference);
        if (!entries.length) {
            citations.forEach(c => { c.ref = { status: 'nolist', entries: [] }; });
            return { entries, uncited: [] };
        }
        const used = new Set();
        for (const c of citations) {
            const first = foldKey(c.firstAuthor);
            const second = c.label.includes(' & ') ? foldKey(c.label.split(' & ')[1].replace(/,.*$/, '')) : null;
            const sfx = (c.yearLabel.match(/^\d{4}([a-z]?)$/) || [])[1] || '';
            let cands = entries.filter(e => e.key.startsWith(first) && (c.year ? e.year === c.year : /in\s*press|n\.\s?d/i.test(e.text.slice(0, 200))));
            if (second) {
                const both = cands.filter(e => e.headKey.includes(second));
                if (both.length) cands = both;
            }
            if (cands.length > 1 && sfx) {
                const s = cands.filter(e => e.suffix === sfx);
                if (s.length) cands = s;
            }
            if (cands.length > 1 && c.label.includes(' et al.')) {
                // "et al." → prefer entries with 3+ authors (two or more separators before the year)
                const many = cands.filter(e => (e.text.slice(0, e.text.search(RE_REF_YEAR)).match(/[,;&]|\band\b/g) || []).length >= 3);
                if (many.length) cands = many;
            }
            if (cands.length > 1 && !c.label.includes(' et al.') && !second) {
                // single author → prefer entries without co-authors
                const solo = cands.filter(e => !/(?:&|\band\b|;)/.test(e.text.slice(0, e.text.search(RE_REF_YEAR))));
                if (solo.length) cands = solo;
            }
            cands.forEach(e => used.add(e.index));
            c.ref = { status: cands.length === 1 ? 'found' : cands.length ? 'ambiguous' : 'missing', entries: cands.map(e => e.text) };
        }
        return { entries, uncited: entries.filter(e => !used.has(e.index)).map(e => e.text) };
    }

    /** "invas*, propagule pressure" → RegExp matching any term as a whole word ("*" = wildcard). */
    function keywordRegex(input) {
        const terms = (input || '').split(/[,;]/).map(t => t.trim()).filter(Boolean);
        if (!terms.length) return null;
        const body = terms.map(t => t.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('[\\p{L}\\p{N}\\-]*')).join('|');
        return new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'giu');
    }

    // -------------------------------------------------------------------------
    // Main entry point
    // -------------------------------------------------------------------------
    /**
     * @param {Array<{name:string, text:string}>} docs
     * @param {{keyword?:string, window?:number, maxContexts?:number}} opts
     */
    function analyse(docs, opts = {}) {
        const kw = keywordRegex(opts.keyword);
        const win = Number.isInteger(opts.window) ? opts.window : 1;
        const maxCtx = opts.maxContexts || 25;
        const map = new Map();
        let order = 0, totalSentences = 0, keywordSentences = 0, mentions = 0;

        for (const doc of docs) {
            const sentences = splitSentences(doc.text);
            totalSentences += sentences.length;

            let allowed = null;
            if (kw) {
                allowed = new Set();
                sentences.forEach((s, i) => {
                    kw.lastIndex = 0;
                    if (kw.test(s)) {
                        keywordSentences++;
                        for (let j = i - win; j <= i + win; j++) if (j >= 0 && j < sentences.length) allowed.add(j);
                    }
                });
            }

            sentences.forEach((s, i) => {
                if (allowed && !allowed.has(i)) return;
                for (const c of extractFromSentence(s)) {
                    mentions++;
                    let e = map.get(c.key);
                    if (!e) {
                        e = { ...c, count: 0, files: new Set(), contexts: [], order: order++ };
                        map.set(c.key, e);
                    }
                    e.count++;
                    e.files.add(doc.name);
                    if (e.contexts.length < maxCtx && !e.contexts.some(x => x.sentence === s && x.file === doc.name)) {
                        e.contexts.push({ file: doc.name, sentence: s });
                    }
                }
            });
        }

        const citations = [...map.values()].map(e => ({ ...e, files: [...e.files] }));
        return { citations, stats: { documents: docs.length, sentences: totalSentences, keywordSentences, mentions, unique: citations.length } };
    }

    return { analyse, matchReferences, splitReferenceEntries, extractFromSentence, splitSentences, stripReferenceSection, keywordRegex, normaliseAuthors, expandYears, foldKey };
});
