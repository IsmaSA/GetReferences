# GetReferences

**→ https://ismasa.github.io/GetReferences/**

Drop a Word document and get every author–year in-text citation in one list. Each entry shows how often it is cited and the sentences it appears in. You can filter the list by keyword and export it as TXT or CSV.

Everything runs **in your browser**. Files are never uploaded (the optional Crossref lookup sends only an author name, year and a few keywords), so it is safe to use on unpublished manuscripts. There is no server to wake up.

## Features

- **.docx and .txt input**, or paste text directly. It reads body text, tables, text boxes, footnotes and endnotes. Text deleted with tracked changes is ignored.
- **Skips the reference list.** Everything after the last *References / Literature cited / Bibliography* heading is ignored.
- **Normalises citation styles**, so the same work is counted once however it is written:

  | In the text | Listed as |
  |---|---|
  | `(Seebens et al., 2017; Pyšek et al. 2020)` | Seebens et al., 2017 · Pyšek et al., 2020 |
  | `Haubrock et al. (2021)`, `Ricciardi et al.’s (2013)` | Haubrock et al., 2021 · Ricciardi et al., 2013 |
  | `Diagne et al. (2021a, b)`, `Moyle (1986, 2002)` | one entry per year |
  | `Soto and Haubrock (2023)`, `García-Berthou & Moyle, 2005` | Soto & Haubrock, 2023 · García-Berthou & Moyle, 2005 |
  | `Cuthbert, Diagne and Courchamp (2022)` | Cuthbert et al., 2022 |
  | `(European Commission, 2014)`, `(van der Velde et al., 2006)` | as written |
  | `(see Jeschke et al., 2014 for a review)`, `(Williamson, 1996, p. 45)` | Jeschke et al., 2014 · Williamson, 1996 |

  Dates and labels such as `(Spring 2011)`, `(Table 2)` or `(June 2015)` are not counted as citations.
- **Keyword filter.** Show only citations in the same sentence as one or more terms, or within ±1 or ±2 sentences. Separate terms with commas and use `*` as a wildcard (`invas*, propagule pressure`).
- **Counts, contexts and a year histogram.** Sort A–Z, by number of citations, by year or by order of appearance. Click a citation to see where it is cited. Click a histogram bar to filter to that year.
- **Full references.**
  - *From your own reference list:* each in-text citation is matched to its entry in the References section, using first author, year, a/b suffix and second author. It flags works **cited but missing from the list** and works **listed but never cited**. This runs offline.
  - *Suggestions from Crossref:* citations without a match automatically get a suggested full reference with a DOI, shown right under the citation. You can turn this off in the options. Only the author surname, year and a few keywords from the citing sentence are sent to `api.crossref.org`, never the document. Suggestions are labelled as unverified.
- **Consistency checks.** Flags the same first author and year written in different ways (*Smith, 2010* vs *Smith et al., 2010*) and odd suffixes (*2021* cited alongside *2021a*, a *b* without an *a*).
- **Export** the list by copying it, as TXT, or as CSV (citation, first author, year, mentions, documents, first context).
- Light and dark mode, works on mobile. Remembers your sort and filter settings; press `/` to jump to the list filter.

Numbered styles (`[12]`, superscripts) are not supported.

## Project structure

```
docs/                 ← the site (served by GitHub Pages from /docs)
├── index.html
├── styles.css
├── script.js         UI: file reading, rendering, export
├── extractor.js      citation engine (no dependencies; also runs in Node)
└── vendor/jszip.min.js   reads .docx files (JSZip 3.10.1, MIT)
tests/
└── extractor.test.js
```

## Development

No build step. To run it locally:

```bash
python3 -m http.server 8000 --directory docs   # then open http://localhost:8000
```

Tests (Node ≥ 18):

```bash
npm test
```

If a citation is missed or something is wrongly picked up, add the sentence as a test case in `tests/extractor.test.js` and adjust the patterns in `docs/extractor.js`. Or [open an issue](https://github.com/IsmaSA/GetReferences/issues) with the sentence.

## Ideas for later

- PDF input (pdf.js)
- Export the matched full references as BibTeX/RIS

## License

MIT
