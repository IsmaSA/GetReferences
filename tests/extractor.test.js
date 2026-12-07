// Run with:  node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../docs/extractor.js');

const labels = s => X.extractFromSentence(s).map(c => c.label);
const all = (text, opts) => X.analyse([{ name: 't.txt', text }], opts).citations.map(c => c.label).sort();

test('grouped parenthetical, with and without comma, accented names', () => {
    assert.deepEqual(labels('Invasions are increasing worldwide (Seebens et al., 2017; Pyšek et al. 2020).'),
        ['Seebens et al., 2017', 'Pyšek et al., 2020']);
});

test('narrative et al. (year) and multiple years with letter suffixes', () => {
    assert.deepEqual(labels('Haubrock et al. (2021) showed that costs rise.'), ['Haubrock et al., 2021']);
    assert.deepEqual(labels('As reported by Diagne et al. (2021a, b), costs are large.'),
        ['Diagne et al., 2021a', 'Diagne et al., 2021b']);
    assert.deepEqual(labels('See also Moyle (1986, 2002).'), ['Moyle, 1986', 'Moyle, 2002']);
    assert.deepEqual(labels('This was shown before (Lodge, 1993a, b).'), ['Lodge, 1993a', 'Lodge, 1993b']);
});

test('two authors with "and" or "&", hyphenated and accented names', () => {
    assert.deepEqual(labels('This matches Soto and Haubrock (2023).'), ['Soto & Haubrock, 2023']);
    assert.deepEqual(labels('This matches García-Berthou & Moyle, 2005.'), ['García-Berthou & Moyle, 2005']);
    assert.deepEqual(labels('(Ricciardi & MacIsaac, 2000)'), ['Ricciardi & MacIsaac, 2000']);
});

test('three or more authors become "et al."', () => {
    assert.deepEqual(labels('Cuthbert, Diagne and Courchamp (2022) agree.'), ['Cuthbert et al., 2022']);
    assert.deepEqual(labels('(Cuthbert, Diagne, & Courchamp, 2022)'), ['Cuthbert et al., 2022']);
});

test('organisations, particles, apostrophes, possessives', () => {
    assert.deepEqual(labels('Most of Europe is affected (European Commission, 2014).'), ['European Commission, 2014']);
    assert.deepEqual(labels('(van der Velde et al., 2006)'), ['van der Velde et al., 2006']);
    assert.deepEqual(labels("O'Brien (1999) disagreed."), ["O'Brien, 1999"]);
    assert.deepEqual(labels("Simberloff's (2009) review"), ['Simberloff, 2009']);
});

test('leading words, trailing text, page numbers, in press', () => {
    assert.deepEqual(labels('(e.g. Blackburn et al., 2011)'), ['Blackburn et al., 2011']);
    assert.deepEqual(labels('(see Jeschke et al., 2014 for a review)'), ['Jeschke et al., 2014']);
    assert.deepEqual(labels('(Williamson, 1996, p. 45)'), ['Williamson, 1996']);
    assert.deepEqual(labels('(Smith, in press)'), ['Smith, in press']);
    assert.deepEqual(labels('(Smith 2010, Jones 2012)'), ['Smith, 2010', 'Jones, 2012']);
});

test('no false positives from dates, tables, figures, statistics', () => {
    assert.deepEqual(labels('Sampling took place during 2010 (Spring 2011).'), []);
    assert.deepEqual(labels('In 2019 (Table 2) we found 30 species (Fig. 3).'), []);
    assert.deepEqual(labels('Records span 1990–2010 (n = 345, 2019).'), []);
    assert.deepEqual(labels('Data were collected (June 2015) in Spain.'), []);
    assert.deepEqual(labels('In Spain 2019 was a dry year.'), []);
});

test('deduplication across spellings and diacritics; counts', () => {
    const r = X.analyse([{ name: 'a', text: 'Costs rise (Diagne et al., 2021). Diagne et al. (2021) agree. Also Pysek et al. 2020 and (Pyšek et al., 2020).' }]);
    const byLabel = Object.fromEntries(r.citations.map(c => [c.label, c.count]));
    assert.equal(byLabel['Diagne et al., 2021'], 2);
    assert.equal(r.citations.filter(c => c.firstAuthor.startsWith('Py')).length, 1);
});

test('sentence splitting keeps et al., e.g., spp. and initials together', () => {
    const s = X.splitSentences('Dreissena spp. spread fast (Karatayev et al., 2015). J. Smith said so. See e.g. Strayer (2010). Next one.');
    assert.deepEqual(s, ['Dreissena spp. spread fast (Karatayev et al., 2015).', 'J. Smith said so.', 'See e.g. Strayer (2010).', 'Next one.']);
});

test('keyword filter with window and wildcard', () => {
    const text = 'Climate is warming (Parmesan, 2006). Many species are invasive (Seebens et al., 2017). Lag phases are common (Crooks, 2005). Unrelated text (Darwin, 1859).';
    assert.deepEqual(all(text, { keyword: 'invasive', window: 0 }), ['Seebens et al., 2017']);
    assert.deepEqual(all(text, { keyword: 'invasive', window: 1 }), ['Crooks, 2005', 'Parmesan, 2006', 'Seebens et al., 2017']);
    assert.deepEqual(all(text, { keyword: 'invas*', window: 0 }), ['Seebens et al., 2017']);
    assert.deepEqual(all(text, { keyword: 'lag phase*, warming', window: 0 }), ['Crooks, 2005', 'Parmesan, 2006']);
});

test('reference section is removed from the last heading on', () => {
    const r = X.stripReferenceSection(['Contents', 'References', 'Intro (Smith, 2010).', 'References', 'Smith J (2010) A paper.']);
    assert.deepEqual(r.body, ['Contents', 'References', 'Intro (Smith, 2010).']);
});

test('square-bracket years and "et al.’s"', () => {
    assert.deepEqual(labels('Dick et al. [2017] proposed the FRR.'), ['Dick et al., 2017']);
    assert.deepEqual(labels('Ricciardi et al.’s (2013) framework.'), ['Ricciardi et al., 2013']);
});

test('matches citations to reference-list entries and finds uncited entries', () => {
    const refs = [
        'Diagne C, Leroy B, Vaissière A-C et al. (2021a) High and rising economic costs of biological invasions worldwide. Nature 592: 571–576.',
        'Diagne C, Catford JA, Essl F, Nuñez MA, Courchamp F (2021b) What are the economic costs of biological invasions? NeoBiota 63: 25–37.',
        'Rahel FJ, Olden JD (2008) Assessing the effects of climate change on aquatic invasive species. Conserv Biol 22: 521–533.',
        'Smith J (2010) Never cited in the text. Journal of Things 1: 1–2.',
    ];
    const r = X.analyse([{ name: 'a', text: 'Costs rise (Diagne et al., 2021a, b). Climate matters (Rahel & Olden, 2008). Lags (Crooks, 2005).' }]);
    const m = X.matchReferences(r.citations, refs);
    const by = Object.fromEntries(r.citations.map(c => [c.label, c.ref]));
    assert.equal(by['Diagne et al., 2021a'].status, 'found');
    assert.match(by['Diagne et al., 2021a'].entries[0], /High and rising/);
    assert.match(by['Diagne et al., 2021b'].entries[0], /NeoBiota/);
    assert.equal(by['Rahel & Olden, 2008'].status, 'found');
    assert.equal(by['Crooks, 2005'].status, 'missing');
    assert.equal(m.uncited.length, 1);
    assert.match(m.uncited[0], /^Smith J/);
});

test('splits APA entries that were run together in pasted text', () => {
    const e = X.splitReferenceEntries(['Soto, I., Haubrock, P. J., & Cuthbert, R. N. (2023). Monitoring programmes are key to tracking invasions. Global Change Biology, 29, 1–12. Smith, J. (2010). A paper that nobody cites at all in this text. Journal of Things, 1, 1–2.']);
    assert.equal(e.length, 2);
    assert.match(e[1], /^Smith, J\./);
});
