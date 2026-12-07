/**
 * GetReferences — UI logic. Everything runs locally; no file is uploaded anywhere.
 * Depends on: vendor/jszip.min.js (reading .docx) and extractor.js (window.CiteX).
 */
(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const els = {
        drop: $('drop-zone'), fileInput: $('file-input'), fileList: $('file-list'), paste: $('paste-input'),
        keyword: $('keyword-input'), windowRow: $('window-row'), skipRefs: $('skip-refs'), clear: $('clear-btn'),
        empty: $('empty-state'), results: $('results'), demo: $('demo-btn'),
        statUnique: $('stat-unique'), statMentions: $('stat-mentions'), statSpan: $('stat-span'), statDocs: $('stat-docs'), statDocsLabel: $('stat-docs-label'),
        kwNote: $('keyword-note'), histWrap: $('histogram-wrap'), hist: $('histogram'), histMin: $('hist-min'), histMax: $('hist-max'),
        checks: $('checks'), checksTitle: $('checks-title'), checksList: $('checks-list'),
        filter: $('filter-input'), sort: $('sort-select'), list: $('ref-list'), noMatch: $('no-match'),
        copy: $('copy-btn'), txt: $('txt-btn'), csv: $('csv-btn'), toast: $('toast'),
    };

    const state = { files: [], window: 1, result: null, visible: [] };
    let nextId = 1;

    // =========================================================================
    // Reading documents
    // =========================================================================
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

    /** Text of one <w:p>, without descending into nested paragraphs (text boxes) or VML fallbacks. */
    function paragraphText(p) {
        let out = '';
        (function walk(node) {
            for (const n of node.childNodes) {
                if (n.nodeType !== 1) continue;
                const ln = n.localName;
                if (n !== p && ln === 'p' && n.namespaceURI === W) continue;          // nested paragraph: handled on its own
                if (ln === 'Fallback' || ln === 'delText' || ln === 'instrText') continue;
                if (n.namespaceURI === W) {
                    if (ln === 't') { out += n.textContent; continue; }
                    if (ln === 'tab' || ln === 'br' || ln === 'cr') { out += ' '; continue; }
                    if (ln === 'noBreakHyphen') { out += '-'; continue; }
                    if (ln === 'sym') { out += ' '; continue; }
                }
                walk(n);
            }
        })(p);
        return out.replace(/\s+/g, ' ').trim();
    }

    function paragraphsFromXml(xmlString) {
        if (!xmlString) return [];
        const doc = new DOMParser().parseFromString(xmlString, 'application/xml');
        const ps = doc.getElementsByTagNameNS(W, 'p');
        const out = [];
        for (const p of ps) {
            // skip paragraphs that live inside an mc:Fallback (duplicate of the modern text box)
            let a = p.parentNode, fallback = false;
            while (a && a.nodeType === 1) { if (a.localName === 'Fallback') { fallback = true; break; } a = a.parentNode; }
            if (fallback) continue;
            const t = paragraphText(p);
            if (t) out.push(t);
        }
        return out;
    }

    async function readDocx(file) {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const main = zip.file('word/document.xml');
        if (!main) throw new Error('not a valid Word document');
        const read = async path => (zip.file(path) ? zip.file(path).async('string') : '');
        const [body, foot, end] = await Promise.all([main.async('string'), read('word/footnotes.xml'), read('word/endnotes.xml')]);
        const notes = [...paragraphsFromXml(foot), ...paragraphsFromXml(end)]
            .filter(t => !/^(?:separator|continuationSeparator)$/i.test(t));
        return { paragraphs: paragraphsFromXml(body), notes };
    }

    async function readText(file) {
        const buf = await file.arrayBuffer();
        let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch { text = new TextDecoder('windows-1252').decode(buf); }
        return { paragraphs: toParagraphs(text), notes: [] };
    }

    /** Plain text → paragraphs. Hard-wrapped lines are re-joined; short lines without end punctuation
     *  (headings such as "References") stay on their own so the reference list can be detected. */
    function toParagraphs(text) {
        const out = [];
        let cur = [];
        const flush = () => { if (cur.length) out.push(cur.join(' ').replace(/\s+/g, ' ').trim()); cur = []; };
        for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
            const t = raw.trim();
            if (!t) { flush(); continue; }
            if (t.length < 60 && !/[.,;:)\]]$/.test(t)) { flush(); out.push(t); continue; }
            cur.push(t);
        }
        flush();
        return out.filter(Boolean);
    }

    async function addFiles(fileList) {
        const added = [];
        for (const f of fileList) {
            const ext = (f.name.split('.').pop() || '').toLowerCase();
            if (state.files.some(x => x.name === f.name && x.size === f.size)) continue;
            const entry = { id: nextId++, name: f.name, size: f.size, ext, paragraphs: [], notes: [], error: null, loading: true };
            state.files.push(entry);
            added.push({ entry, f });
        }
        if (!added.length) return;
        renderFiles();
        await Promise.all(added.map(async ({ entry, f }) => {
            try {
                if (entry.ext === 'docx') Object.assign(entry, await readDocx(f));
                else if (['txt', 'md', 'text'].includes(entry.ext)) Object.assign(entry, await readText(f));
                else if (entry.ext === 'doc') throw new Error('old .doc format: save it as .docx in Word first');
                else if (entry.ext === 'pdf') throw new Error('PDF is not supported yet: use the .docx');
                else throw new Error('unsupported file type');
            } catch (e) {
                entry.error = e.message || String(e);
            }
            entry.loading = false;
        }));
        const ok = added.filter(a => !a.entry.error).length;
        if (ok) toast(`Read ${ok} file${ok > 1 ? 's' : ''}`);
        renderFiles();
        run();
    }

    // =========================================================================
    // Analysis
    // =========================================================================
    function collectDocs() {
        const skip = els.skipRefs.checked;
        const docs = [];
        for (const f of state.files) {
            if (f.error || f.loading) continue;
            const { body, removed } = skip ? CiteX.stripReferenceSection(f.paragraphs) : { body: f.paragraphs, removed: 0 };
            f.removedRefs = removed;
            docs.push({ name: f.name, text: [...body, ...f.notes].join('\n\n') });
        }
        const pasted = els.paste.value.trim();
        if (pasted) {
            const paras = toParagraphs(pasted);
            const body = skip ? CiteX.stripReferenceSection(paras).body : paras;
            docs.push({ name: 'Pasted text', text: body.join('\n\n') });
        }
        return docs;
    }

    function run() {
        const docs = collectDocs();
        renderFiles();
        els.clear.hidden = !(state.files.length || els.paste.value.trim());
        if (!docs.length) {
            state.result = null;
            els.results.hidden = true;
            els.empty.hidden = false;
            return;
        }
        state.result = CiteX.analyse(docs, { keyword: els.keyword.value, window: state.window, maxContexts: 30 });
        state.result.docCount = docs.length;
        els.empty.hidden = true;
        els.results.hidden = false;
        renderSummary();
        renderList();
    }

    const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
    const runSoon = debounce(run, 180);

    // =========================================================================
    // Rendering
    // =========================================================================
    const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fmtSize = b => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;

    function renderFiles() {
        els.fileList.innerHTML = state.files.map(f => {
            let meta;
            if (f.loading) meta = 'Reading…';
            else if (f.error) meta = esc(f.error);
            else {
                meta = `${fmtSize(f.size)} · ${f.paragraphs.length} paragraphs`;
                if (f.notes.length) meta += ` · ${f.notes.length} notes`;
                if (els.skipRefs.checked && f.removedRefs) meta += ' · reference list skipped';
            }
            const badge = f.error ? 'err' : f.ext === 'docx' ? '' : 'txt';
            return `<li class="file-item">
                <span class="file-badge ${badge}">${esc(f.ext.slice(0, 4).toUpperCase() || '?')}</span>
                <span><div class="file-name" title="${esc(f.name)}">${esc(f.name)}</div><div class="file-meta ${f.error ? 'err' : ''}">${meta}</div></span>
                <button class="icon-btn" data-remove="${f.id}" title="Remove" aria-label="Remove ${esc(f.name)}">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
                </button></li>`;
        }).join('');
    }

    function renderSummary() {
        const { citations, stats, docCount } = state.result;
        els.statUnique.textContent = stats.unique.toLocaleString();
        els.statMentions.textContent = stats.mentions.toLocaleString();
        els.statDocs.textContent = docCount;
        els.statDocsLabel.textContent = docCount === 1 ? 'document' : 'documents';
        const years = citations.map(c => c.year).filter(Boolean);
        els.statSpan.textContent = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : '–';

        const kw = els.keyword.value.trim();
        if (kw) {
            const where = state.window === 0 ? 'in the same sentence as' : `within ±${state.window} sentence${state.window > 1 ? 's' : ''} of`;
            els.kwNote.innerHTML = stats.keywordSentences
                ? `Showing only citations ${where} <strong>${esc(kw)}</strong> (found in ${stats.keywordSentences} sentence${stats.keywordSentences > 1 ? 's' : ''}).`
                : `<strong>${esc(kw)}</strong> was not found in the text.`;
            els.kwNote.hidden = false;
        } else els.kwNote.hidden = true;

        renderHistogram(citations);
        renderChecks(citations);
    }

    /** Flag likely inconsistencies: same first author + year written in different ways, and odd a/b suffixes. */
    function findIssues(citations) {
        const issues = [];
        const byAuthorYear = new Map();
        for (const c of citations) {
            if (!c.year) continue;
            const k = CiteX.foldKey(c.firstAuthor) + '|' + c.year;
            if (!byAuthorYear.has(k)) byAuthorYear.set(k, []);
            byAuthorYear.get(k).push(c);
        }
        for (const group of byAuthorYear.values()) {
            const author = group[0].firstAuthor;
            // 1) Different author forms for the same first author and year
            const forms = [...new Set(group.map(c => c.label.replace(/,\s*\S+$/, '')))];
            if (forms.length > 1) {
                issues.push({ author, html: `<b>${esc(author)} ${group[0].year}</b> is written as ${forms.map(f => `“${esc(f)}”`).join(' and ')}. Same paper, or two papers that need <i>a</i>/<i>b</i>?` });
            }
            // 2) Suffix problems within one author form
            for (const form of forms) {
                const sfx = group.filter(c => c.label.startsWith(form + ',')).map(c => (c.yearLabel.match(/\d{4}([a-z]?)/) || [])[1] || '');
                const letters = sfx.filter(Boolean).sort();
                if (!letters.length) continue;
                const y = group[0].year;
                if (sfx.includes('')) issues.push({ author, html: `<b>${esc(form)}</b> is cited both as ${y} and ${y}${letters[0]}.` });
                else if (letters.length === 1) issues.push({ author, html: `<b>${esc(form)}, ${y}${letters[0]}</b> is the only ${y} paper. Is the suffix needed?` });
                else {
                    const missing = [];
                    for (let ch = 97; ch < letters[letters.length - 1].charCodeAt(0); ch++) if (!letters.includes(String.fromCharCode(ch))) missing.push(y + String.fromCharCode(ch));
                    if (missing.length) issues.push({ author, html: `<b>${esc(form)}</b>: ${letters.map(l => y + l).join(', ')} are cited but ${missing.join(', ')} is not.` });
                }
            }
        }
        return issues;
    }

    function renderChecks(citations) {
        const issues = findIssues(citations);
        els.checks.hidden = !issues.length;
        if (!issues.length) return;
        els.checksTitle.textContent = `${issues.length} thing${issues.length > 1 ? 's' : ''} to check`;
        els.checksList.innerHTML = issues.slice(0, 40).map(i => `<li><span>${i.html}</span><button data-show="${esc(i.author)}">Show</button></li>`).join('');
    }

    function renderHistogram(citations) {
        const years = citations.map(c => c.year).filter(Boolean);
        if (years.length < 3) { els.histWrap.hidden = true; return; }
        els.histWrap.hidden = false;
        const min = Math.min(...years), max = Math.max(...years), span = max - min + 1;
        const bin = span <= 70 ? 1 : span <= 200 ? 5 : 10;
        const start = Math.floor(min / bin) * bin;
        const n = Math.floor((max - start) / bin) + 1;
        const counts = new Array(n).fill(0);
        years.forEach(y => counts[Math.floor((y - start) / bin)]++);
        const top = Math.max(...counts);
        els.hist.innerHTML = counts.map((c, i) => {
            const from = start + i * bin, label = bin === 1 ? from : `${from}–${from + bin - 1}`;
            return `<div class="bar ${c ? '' : 'zero'}" style="height:${c ? Math.max(6, (c / top) * 100) : 0}%" title="${label}: ${c} work${c === 1 ? '' : 's'}" data-year="${bin === 1 ? from : ''}"></div>`;
        }).join('');
        els.histMin.textContent = start;
        els.histMax.textContent = start + (n - 1) * bin + (bin > 1 ? bin - 1 : 0);
    }

    function sorted(list) {
        const by = els.sort.value;
        const a = [...list];
        const alpha = (x, y) => x.key.localeCompare(y.key);
        const yr = c => c.year ?? 9999;
        if (by === 'alpha') a.sort((x, y) => CiteX.foldKey(x.firstAuthor).localeCompare(CiteX.foldKey(y.firstAuthor)) || yr(x) - yr(y) || alpha(x, y));
        if (by === 'count') a.sort((x, y) => y.count - x.count || alpha(x, y));
        if (by === 'year') a.sort((x, y) => yr(y) - yr(x) || alpha(x, y));
        if (by === 'year-asc') a.sort((x, y) => yr(x) - yr(y) || alpha(x, y));
        if (by === 'order') a.sort((x, y) => x.order - y.order);
        return a;
    }

    /** Wrap ranges matched by the given regexes in <mark>, escaping everything else. */
    function highlight(text, rules) {
        const ranges = [];
        for (const { re, cls } of rules) {
            if (!re) continue;
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text))) {
                if (!m[0]) { re.lastIndex++; continue; }
                const r = [m.index, m.index + m[0].length, cls];
                if (!ranges.some(o => r[0] < o[1] && r[1] > o[0])) ranges.push(r);
                if (!re.global) break;
            }
        }
        ranges.sort((a, b) => a[0] - b[0]);
        let out = '', pos = 0;
        for (const [s, e, cls] of ranges) { out += esc(text.slice(pos, s)) + `<mark class="${cls}">${esc(text.slice(s, e))}</mark>`; pos = e; }
        return out + esc(text.slice(pos));
    }

    function renderList() {
        const q = CiteX.foldKey(els.filter.value);
        const list = sorted(state.result.citations).filter(c => !q || c.key.includes(q) || CiteX.foldKey(c.files.join(' ')).includes(q));
        state.visible = list;
        els.noMatch.hidden = list.length > 0 || !state.result.citations.length;
        if (!state.result.citations.length) {
            els.list.innerHTML = `<li class="no-match">No author–year citations found${els.keyword.value.trim() ? ' near this keyword' : ''}.</li>`;
            return;
        }
        const kwRe = CiteX.keywordRegex(els.keyword.value);
        const hot = Math.max(3, Math.ceil(Math.max(...state.result.citations.map(c => c.count)) * 0.5));
        const multiFile = state.result.docCount > 1;

        els.list.innerHTML = list.slice(0, 2000).map((c, i) => {
            const cut = c.label.lastIndexOf(', ');
            const authors = c.label.slice(0, cut), year = c.label.slice(cut + 2);
            const y4 = (year.match(/\d{4}/) || [year])[0];
            const citeRe = new RegExp(`${reEsc(c.firstAuthor)}[^;]{0,90}?${reEsc(y4)}[a-z]?`, 'gu');
            const ctx = c.contexts.map(x => `<p class="ctx">${multiFile ? `<span class="ctx-file">${esc(x.file)}</span>` : ''}${highlight(x.sentence, [{ re: citeRe, cls: 'cite' }, { re: kwRe, cls: 'kw' }])}</p>`).join('');
            const more = c.count > c.contexts.length ? `<p class="ctx-more">+ ${c.count - c.contexts.length} more mention${c.count - c.contexts.length > 1 ? 's' : ''}</p>` : '';
            return `<li class="ref" data-i="${i}" style="animation-delay:${Math.min(i, 20) * 12}ms">
                <div class="ref-row" role="button" tabindex="0" aria-expanded="false">
                    <span class="ref-num">${i + 1}</span>
                    <span class="ref-label">${esc(authors)}<span class="yr">, ${esc(year)}</span></span>
                    <span class="ref-actions"><button class="icon-btn" data-copy="${i}" title="Copy">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button></span>
                    <span class="count ${c.count >= hot ? 'hot' : ''}" title="Cited ${c.count}× in the text">${c.count}×</span>
                    <span class="chev" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></span>
                </div>
                <div class="contexts">${ctx}${more}</div>
            </li>`;
        }).join('');
    }

    // =========================================================================
    // Export
    // =========================================================================
    const plainList = () => state.visible.map(c => c.label).join('\n');
    const stamp = () => new Date().toISOString().slice(0, 10);

    function download(name, content, type) {
        const url = URL.createObjectURL(new Blob([content], { type }));
        const a = Object.assign(document.createElement('a'), { href: url, download: name });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function toCsv() {
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const rows = [['citation', 'first_author', 'year', 'mentions', 'documents', 'first_context']];
        state.visible.forEach(c => rows.push([c.label, c.firstAuthor, c.yearLabel, c.count, c.files.join('; '), c.contexts[0]?.sentence]));
        return '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n');
    }

    async function copyText(text, msg) {
        try { await navigator.clipboard.writeText(text); toast(msg); }
        catch { toast('Could not access the clipboard'); }
    }

    function toast(msg) {
        els.toast.textContent = msg;
        els.toast.hidden = false;
        requestAnimationFrame(() => els.toast.classList.add('show'));
        clearTimeout(toast.t);
        toast.t = setTimeout(() => { els.toast.classList.remove('show'); setTimeout(() => (els.toast.hidden = true), 200); }, 2200);
    }

    // =========================================================================
    // Events
    // =========================================================================
    document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => { t.classList.toggle('is-active', t === tab); t.setAttribute('aria-selected', t === tab); });
        document.querySelectorAll('.tab-panel').forEach(p => (p.hidden = p.dataset.panel !== tab.dataset.tab));
        if (tab.dataset.tab === 'paste') els.paste.focus();
    }));

    els.drop.addEventListener('click', () => els.fileInput.click());
    els.drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); } });
    els.fileInput.addEventListener('change', () => { addFiles(els.fileInput.files); els.fileInput.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => els.drop.addEventListener(ev, e => { e.preventDefault(); els.drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach(ev => els.drop.addEventListener(ev, e => { e.preventDefault(); els.drop.classList.remove('is-over'); }));
    els.drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
    // Dropping anywhere on the page works too
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files?.length && !els.drop.contains(e.target)) addFiles(e.dataTransfer.files); });

    els.fileList.addEventListener('click', e => {
        const b = e.target.closest('[data-remove]');
        if (!b) return;
        state.files = state.files.filter(f => f.id !== +b.dataset.remove);
        run();
    });

    els.paste.addEventListener('input', runSoon);
    els.keyword.addEventListener('input', () => { els.windowRow.setAttribute('aria-disabled', !els.keyword.value.trim()); runSoon(); });
    els.skipRefs.addEventListener('change', run);
    els.windowRow.querySelectorAll('[data-window]').forEach(b => b.addEventListener('click', () => {
        state.window = +b.dataset.window;
        els.windowRow.querySelectorAll('[data-window]').forEach(x => { x.classList.toggle('is-on', x === b); x.setAttribute('aria-checked', x === b); });
        run();
    }));

    els.filter.addEventListener('input', () => state.result && renderList());
    els.sort.addEventListener('change', () => state.result && renderList());

    els.list.addEventListener('click', e => {
        const cp = e.target.closest('[data-copy]');
        if (cp) { e.stopPropagation(); copyText(state.visible[+cp.dataset.copy].label, 'Citation copied'); return; }
        const row = e.target.closest('.ref-row');
        if (!row) return;
        const li = row.parentElement;
        li.classList.toggle('open');
        row.setAttribute('aria-expanded', li.classList.contains('open'));
    });
    els.list.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('ref-row')) { e.preventDefault(); e.target.click(); } });

    els.hist.addEventListener('click', e => {
        const y = e.target.closest('.bar')?.dataset.year;
        if (y) { els.filter.value = y; renderList(); }
    });

    els.checksList.addEventListener('click', e => {
        const b = e.target.closest('[data-show]');
        if (!b) return;
        els.filter.value = b.dataset.show;
        renderList();
        els.filter.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    // "/" jumps to the list filter
    document.addEventListener('keydown', e => {
        if (e.key === '/' && !e.target.closest('input, textarea, select') && state.result) { e.preventDefault(); els.filter.focus(); }
    });

    els.copy.addEventListener('click', () => copyText(plainList(), `Copied ${state.visible.length} citations`));
    els.txt.addEventListener('click', () => download(`references_${stamp()}.txt`, plainList(), 'text/plain;charset=utf-8'));
    els.csv.addEventListener('click', () => download(`references_${stamp()}.csv`, toCsv(), 'text/csv;charset=utf-8'));

    els.clear.addEventListener('click', () => {
        state.files = []; els.paste.value = ''; els.keyword.value = ''; els.filter.value = '';
        els.windowRow.setAttribute('aria-disabled', 'true');
        run(); toast('Cleared');
    });

    els.demo.addEventListener('click', () => {
        els.paste.value = `Biological invasions are among the main drivers of biodiversity loss (IPBES, 2023; Pyšek et al., 2020). Since Elton (1958), ecologists have asked why some introduced species become invasive while most fail. Propagule pressure is consistently the best predictor of establishment success (Lockwood et al., 2005; Simberloff, 2009). Many invasions show a lag phase before rapid spread (Crooks, 2005), and the economic costs of invasive species keep rising (Diagne et al., 2021a, b; Haubrock et al., 2021). Soto and Haubrock (2023) showed that freshwater ecosystems are especially affected, in line with earlier work by García-Berthou & Moyle (2005). Most of Europe now has binding regulation (European Commission, 2014), although propagule pressure from the pet trade remains high (see Lockwood et al., 2005 for a review).`;
        document.querySelector('.tab[data-tab="paste"]').click();
        run();
    });

    // Remember sort, window and reference-list choice between visits (this browser only)
    const PREF = 'getreferences.prefs';
    function savePrefs() {
        try { localStorage.setItem(PREF, JSON.stringify({ sort: els.sort.value, window: state.window, skipRefs: els.skipRefs.checked })); } catch { /* storage unavailable */ }
    }
    try {
        const p = JSON.parse(localStorage.getItem(PREF) || '{}');
        if (p.sort && [...els.sort.options].some(o => o.value === p.sort)) els.sort.value = p.sort;
        if (typeof p.skipRefs === 'boolean') els.skipRefs.checked = p.skipRefs;
        if ([0, 1, 2].includes(p.window)) els.windowRow.querySelector(`[data-window="${p.window}"]`).click();
    } catch { /* ignore */ }
    [els.sort, els.skipRefs].forEach(el => el.addEventListener('change', savePrefs));
    els.windowRow.addEventListener('click', savePrefs);

    run();
})();
