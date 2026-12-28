# Ipon savings tracker

An offline-first savings tracker. Plain HTML, CSS and JavaScript with no build step, no dependencies and no backend. Data lives in the browser's IndexedDB.

## Run

    npm start      # http://localhost:5173 (set PORT to change)
    npm test       # logic tests

## Put it on a phone

Upload the project to any static host with HTTPS (GitHub Pages, Netlify, Cloudflare Pages). Browsers only allow installing and offline use over HTTPS or on `localhost`. All paths are relative, so a subfolder works too.

Data belongs to the address it was entered on. When moving to a new address, save a backup on the old one and restore it on the new one.

## Releasing a change

Bump `VERSION` in `sw.js`, and add any new file to its `FILES` list. Without this, installed copies keep the old files.

## Layout

- `js/core.js`: money, balances, reports, backup format (no DOM, tested)
- `js/store.js`: IndexedDB
- `js/app.js`, `js/charts.js`: interface
- `js/theme.js`: colour theme and light or dark mode (colours are at the top of `styles.css`)
- `sw.js`: offline cache
- `tools/`: local server and icon generator
