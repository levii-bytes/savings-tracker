import * as core from './core.js';
import * as store from './store.js';
import { flowChart, balanceChart } from './charts.js';

const $ = (sel, root = document) => root.querySelector(sel);
const main = $('#main');
const dialog = $('#dialog');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => crypto.randomUUID?.() ??
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

let S = core.emptyState();
let label = null; // label filter on the savings page
let ledgerLimit = 100;
let installEvent = null;
const report = { mode: 'daily', day: core.toDay().slice(0, 7), month: core.toDay().slice(0, 4), scope: 'all', open: new Set() };

/* ---------- formatting ---------- */

const money = (cents) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: S.settings.currency, currencyDisplay: 'narrowSymbol' }).format(cents / 100);
const signed = (cents) => (cents > 0 ? '+' : '') + money(cents);
const plain = (cents) => (cents / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (day, opts) => core.dayToDate(day).toLocaleDateString('en-PH', opts);
const longDate = (day) => date(day, { month: 'short', day: 'numeric', year: 'numeric' });
const clock = (t) => t.time
  ? new Date(`${t.date}T${t.time}`).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '';
const when = (t) => longDate(t.date) + (t.time ? `, ${clock(t)}` : '');
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const account = (id) => S.accounts.find((a) => a.id === id);
const allIds = () => new Set(S.accounts.map((a) => a.id));
const allLabels = () => core.cleanLabels(S.accounts.flatMap((a) => a.labels)).sort((a, b) => a.localeCompare(b));
const hasLabel = (a, l) => a.labels.some((x) => x.toLowerCase() === l.toLowerCase());
const kind = { deposit: 'Deposit', withdrawal: 'Withdrawal', transfer: 'Transfer', opening: 'Opening balance' };
const swatch = (a) => `<span class="swatch c-${a.color}" aria-hidden="true">${esc([...a.name][0].toUpperCase())}</span>`;

/* ---------- saving ---------- */

async function save(fn, { message, undo = false, counts = true } = {}) {
  const before = undo ? structuredClone(S) : null;
  hideToast();
  try {
    S = await store.update((s) => {
      const next = fn(s) ?? s;
      if (counts) core.noteChange(next.meta);
      return next;
    });
  } catch (err) {
    console.error(err);
    toast('That could not be saved. Your device may be out of storage.');
    return false;
  }
  render();
  if (message) {
    toast(message, before && {
      text: 'Undo',
      run: () => save(() => before, { message: 'Undone.', counts: false }),
    });
  }
  return true;
}

let toastTimer;
let toastAction;
function toast(message, action, sticky = false) {
  clearTimeout(toastTimer);
  toastAction = action?.run;
  $('#toast').innerHTML = `<div><span>${esc(message)}</span>${action ? `<button type="button" data-action="toast">${esc(action.text)}</button>` : ''}</div>`;
  if (!sticky) toastTimer = setTimeout(hideToast, action ? 10000 : 5000);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('#toast').innerHTML = '';
}

/* ---------- pages ---------- */

const route = () => location.hash.replace(/^#\/?/, '').split('/');

function render() {
  const focusId = main.contains(document.activeElement) ? document.activeElement.id : '';
  const [page, id] = route();
  const current = ['reports', 'backup', 'settings'].includes(page) ? page : 'savings';
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.dataset.nav === current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('.add').hidden = !S.accounts.length;
  if (page === 'reports') reportsPage();
  else if (page === 'backup') backupPage();
  else if (page === 'settings') settingsPage();
  else if (page === 'account' && account(id)) accountPage(account(id));
  else savingsPage();
  renderReminder();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

function entryRow(tx, amount, detail, right) {
  const title = tx.note || (tx.type === 'transfer'
    ? `${account(tx.accountId).name} to ${account(tx.toAccountId).name}` : kind[tx.type]);
  return `<li><button type="button" class="entry" data-action="edit-entry" data-id="${tx.id}">
    <span class="what"><b>${esc(title)}</b><small>${esc(detail)}</small></span>
    <span class="amt"><b>${amount}</b>${right ? `<small>${right}</small>` : ''}</span></button></li>`;
}
/** Second line of an entry. A transfer without a note already has the names as its title. */
const accountNames = (tx) => tx.type !== 'transfer' ? account(tx.accountId).name
  : tx.note ? `${account(tx.accountId).name} to ${account(tx.toAccountId).name}` : 'Transfer';

function savingsPage() {
  if (!S.accounts.length) {
    main.innerHTML = `<section class="empty"><h1>Start your savings passbook</h1>
      <p>Add each place you keep savings, such as a bank account, an e-wallet or an alkansya. Everything stays on this device and works offline.</p>
      <div class="actions"><button type="button" class="primary" data-action="new-account">Add an account</button>
      <button type="button" data-action="restore">Restore a backup</button></div></section>`;
    return;
  }
  const labels = allLabels();
  if (label && !labels.some((l) => l.toLowerCase() === label.toLowerCase())) label = null;
  const shown = label ? S.accounts.filter((a) => hasLabel(a, label)) : S.accounts;
  const ids = new Set(shown.map((a) => a.id));
  const month = core.buildReport(S.txs, ids, core.toDay().slice(0, 7)).total;
  const recent = S.txs.filter((t) => core.touches(t, ids)).sort(core.byTime).reverse().slice(0, 8);
  const chip = (text, value) =>
    `<button type="button" id="chip-${labels.indexOf(value)}" class="chip" data-action="filter-label" data-label="${esc(value ?? '')}" aria-pressed="${value === label}">${esc(text)}</button>`;
  main.innerHTML = `
    <section class="total"><h1>${label ? `Savings labelled ${esc(label)}` : 'Total savings'}</h1>
      <p class="hero">${money(core.balanceOf(S.txs, ids))}</p>
      <p class="muted">${signed(month.in - month.out)} so far in ${date(core.toDay(), { month: 'long' })}</p></section>
    <div class="cols"><section><div class="head"><h2>Accounts</h2><button type="button" data-action="new-account">Add account</button></div>
      ${labels.length ? `<div class="chips" role="group" aria-label="Filter by label">${chip('All', null)}${labels.map((l) => chip(l, l)).join('')}</div>` : ''}
      <ul class="list">${shown.map((a) => `<li><a class="acct" href="#/account/${a.id}">${swatch(a)}
        <span class="what"><b>${esc(a.name)}</b>${a.labels.length ? `<small>${esc(a.labels.join(', '))}</small>` : ''}</span>
        <span class="amt"><b>${money(core.balanceOf(S.txs, new Set([a.id])))}</b></span></a></li>`).join('')}</ul></section>
    <section><div class="head"><h2>Recent entries</h2></div>
      ${recent.length ? `<ul class="list">${recent.map((t) => {
        const n = core.netOf(t, ids);
        return entryRow(t, n || t.type !== 'transfer' ? signed(n) : money(t.amount), `${when(t)}, ${accountNames(t)}`);
      }).join('')}</ul>` : '<p class="blank">No entries yet. Add your first deposit to see it here.</p>'}</section></div>`;
}

function accountPage(a) {
  const rows = core.ledger(S.txs, a.id);
  main.innerHTML = `<a class="back" href="#/">All savings</a>
    <section class="total"><h1>${swatch(a)}${esc(a.name)}</h1>
      <p class="hero">${money(rows[0]?.balance ?? 0)}</p>
      ${a.labels.length ? `<p class="muted">${esc(a.labels.join(', '))}</p>` : ''}
      <div class="actions"><button type="button" class="primary" data-action="new-entry" data-account="${a.id}">Add entry</button>
      <button type="button" data-action="edit-account" data-id="${a.id}">Edit account</button></div></section>
    <section><div class="head"><h2>Entries</h2>${rows.length ? '<span class="muted">Amount, then balance after</span>' : ''}</div>
    ${rows.length ? `<ul class="list">${rows.slice(0, ledgerLimit).map((r) =>
      entryRow(r.tx, signed(r.amount), when(r.tx), money(r.balance))).join('')}</ul>`
      : '<p class="blank">No entries in this account yet.</p>'}
    ${rows.length > ledgerLimit ? `<p><button type="button" id="more" data-action="more">Show ${Math.min(100, rows.length - ledgerLimit)} more</button></p>` : ''}</section>`;
}

function scopeIds() {
  const [type, value] = [report.scope.slice(0, 2), report.scope.slice(2)];
  if (type === 'a:' && account(value)) return new Set([value]);
  if (type === 'l:') {
    const ids = S.accounts.filter((a) => hasLabel(a, value)).map((a) => a.id);
    if (ids.length) return new Set(ids);
  }
  report.scope = 'all';
  return allIds();
}

function reportsPage() {
  if (!S.accounts.length) {
    main.innerHTML = `<section class="empty"><h1>Reports</h1><p>Reports show your savings by day and by month. Add an account to begin.</p>
      <div class="actions"><button type="button" class="primary" data-action="new-account">Add an account</button></div></section>`;
    return;
  }
  const ids = scopeIds();
  const daily = report.mode === 'daily';
  const period = daily ? report.day : report.month;
  const r = core.buildReport(S.txs, ids, period);
  const title = daily ? date(`${period}-01`, { month: 'long', year: 'numeric' }) : period;
  const unit = daily ? 'month' : 'year';
  const now = core.toDay().slice(0, period.length);
  const name = (b, long) => daily
    ? date(b.key, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { day: 'numeric' })
    : date(`${b.key}-01`, { month: long ? 'long' : 'short' });
  const option = (value, text) => `<option value="${esc(value)}"${report.scope === value ? ' selected' : ''}>${esc(text)}</option>`;
  const labels = allLabels();
  const row = (b) => {
    const open = daily && report.open.has(b.key);
    const transferOnly = daily && !b.in && !b.out && !b.opening;
    return `<tr><th scope="row"><button type="button" id="row-${b.key}" class="link" data-action="${daily ? 'toggle-day' : 'open-month'}" data-key="${b.key}"${daily ? ` aria-expanded="${open}"` : ''}>${name(b, true)}</button></th>
      <td>${b.in ? plain(b.in) : '–'}</td><td>${b.out ? plain(b.out) : '–'}</td><td>${plain(b.balance)}${b.opening ? `<small>includes ${plain(b.opening)} opening</small>` : ''}${transferOnly ? '<small>transfer only</small>' : ''}</td></tr>
      ${open ? `<tr class="detail"><td colspan="4"><ul class="list">${b.txs.slice().reverse().map((t) => {
        const n = core.netOf(t, ids);
        return entryRow(t, n || t.type !== 'transfer' ? signed(n) : money(t.amount), [t.type !== 'transfer' && kind[t.type], accountNames(t), clock(t)].filter(Boolean).join(', '));
      }).join('')}</ul></td></tr>` : ''}`;
  };
  main.innerHTML = `<h1>Reports</h1>
    <div class="filters"><div class="seg" role="group" aria-label="Report type">
      <button type="button" id="mode-daily" data-action="mode" data-mode="daily" aria-pressed="${daily}">Daily</button>
      <button type="button" id="mode-monthly" data-action="mode" data-mode="monthly" aria-pressed="${!daily}">Monthly</button></div>
      <div class="stepper"><button type="button" id="prev" data-action="step" data-by="-1" aria-label="Previous ${unit}">‹</button>
      <h2 aria-live="polite">${title}</h2>
      <button type="button" id="next" data-action="step" data-by="1" aria-label="Next ${unit}"${period >= now ? ' disabled' : ''}>›</button></div>
      <select id="scope" aria-label="Accounts to include">${option('all', 'All accounts')}
        ${labels.length ? `<optgroup label="Labels">${labels.map((l) => option(`l:${l}`, l)).join('')}</optgroup>` : ''}
        <optgroup label="Accounts">${S.accounts.map((a) => option(`a:${a.id}`, a.name)).join('')}</optgroup></select></div>
    <dl class="tiles"><div><dt>Money in</dt><dd>${money(r.total.in)}</dd></div><div><dt>Money out</dt><dd>${money(r.total.out)}</dd></div>
      <div><dt>Net saved</dt><dd>${signed(r.total.in - r.total.out)}</dd></div>
      <div><dt>${period === now ? 'Balance now' : 'Closing balance'}</dt><dd>${money(r.total.end)}</dd></div></dl>
    ${r.rows.length ? `
    <section class="panel"><div class="head"><h3>Money in and out by ${daily ? 'day' : 'month'}</h3>
      <span class="legend"><i class="in"></i>In <i class="out"></i>Out</span></div><div class="chart" id="flow"></div></section>
    <section class="panel"><h3>Balance at the end of each ${daily ? 'day' : 'month'}</h3><div class="chart" id="balance"></div></section>
    <section class="panel"><div class="head"><h3>Details</h3><span class="muted">Select a ${daily ? 'day to see its entries' : 'month to see its days'}</span></div>
      <table><thead><tr><th scope="col">${daily ? 'Day' : 'Month'}</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Balance</th></tr></thead>
      <tbody>${r.rows.slice().reverse().map(row).join('')}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>${plain(r.total.in)}</td><td>${plain(r.total.out)}</td><td>${plain(r.total.end)}</td></tr></tfoot></table></section>`
    : `<p class="blank">No entries in ${title}. Use the arrows to look at another ${unit}.</p>`}`;
  if (!r.rows.length) return;
  const tip = (b) => `<b>${name(b, true)}</b><span><i class="in"></i>In ${money(b.in)}</span><span><i class="out"></i>Out ${money(b.out)}</span><span>Balance ${money(b.balance)}</span>`;
  flowChart($('#flow'), r, name, tip);
  balanceChart($('#balance'), r, name, tip);
}

function backupPage() {
  const { meta } = S;
  const has = S.accounts.length > 0;
  const last = meta.lastBackupAt
    ? new Date(meta.lastBackupAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : null;
  const status = !has ? 'There is nothing to back up yet.'
    : !last ? 'You have not made a backup yet.'
    : meta.changes ? `Last backup ${last}. ${plural(meta.changes, 'change')} since then.` : `Everything is backed up. Last backup ${last}.`;
  const canShare = has && navigator.canShare?.({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] });
  main.innerHTML = `<h1>Backup</h1>
    <section class="panel"><h2>Back up</h2><p>${status}</p>
      <p class="muted">Your savings are stored only in this browser. Clearing its data or losing the device erases them, so keep a copy in cloud storage or on another device. The file is not encrypted.</p>
      <div class="actions"><button type="button" class="primary" data-action="backup"${has ? '' : ' disabled'}>Save backup file</button>
      ${canShare ? '<button type="button" data-action="share">Share backup</button>' : ''}</div></section>
    <section class="panel"><h2>Restore</h2><p>Load a backup file saved from Ipon. It replaces everything currently in the app, and you will see what is in the file first.</p>
      <div class="actions"><button type="button" data-action="restore">Choose backup file</button></div></section>`;
}

function settingsPage() {
  const { settings } = S;
  const { MODES, THEMES, get } = window.iponTheme;
  const chosen = get();
  const title = (t) => t[0].toUpperCase() + t.slice(1);
  const radio = (name, value) => `<input type="radio" name="${name}" id="${name}-${value}" value="${value}"${chosen[name] === value ? ' checked' : ''}>`;
  main.innerHTML = `<h1>Settings</h1>
    <section class="panel"><h2>Appearance</h2>
      <fieldset class="setting"><legend>Colour theme</legend><div class="themes">${THEMES.map((t) =>
        `<label>${radio('theme', t)}<span><i class="t-${t}"></i>${title(t)}</span></label>`).join('')}</div></fieldset>
      <fieldset class="setting"><legend>Mode</legend><div class="seg">${MODES.map((m) =>
        `<label>${radio('mode', m)}<span>${title(m)}</span></label>`).join('')}</div></fieldset>
      <p class="muted">Auto follows this device's light or dark setting.</p></section>
    <section class="panel"><h2>Preferences</h2><div class="fields">
      <label>Remind me to back up<select id="every">${core.REMINDER_DAYS.map((d) => `<option value="${d}"${d === settings.backupEvery ? ' selected' : ''}>${d ? `Every ${d} days` : 'Never'}</option>`).join('')}</select></label>
      <label>Currency<select id="currency">${core.CURRENCIES.map((c) => `<option value="${c}"${c === settings.currency ? ' selected' : ''}>${c} – ${esc(new Intl.DisplayNames('en', { type: 'currency' }).of(c))}</option>`).join('')}</select></label></div>
      <p class="muted">Reminders appear in the app when there are changes to back up. Changing the currency changes the symbol only; amounts are not converted.</p></section>
    ${installEvent ? `<section class="panel"><h2>Install</h2><p>Add Ipon to this device so it opens like an app.</p><div class="actions"><button type="button" data-action="install">Install Ipon</button></div></section>` : ''}`;
}

function renderReminder() {
  const due = core.backupDue(S.meta, S.settings.backupEvery);
  const el = $('#reminder');
  el.hidden = !due;
  $('#backup-dot').hidden = !due;
  if (!due) return (el.innerHTML = '');
  el.innerHTML = `<p><b>Time to back up.</b> ${plural(S.meta.changes, 'change')} ${S.meta.changes === 1 ? 'exists' : 'exist'} only on this device.</p>
    <div class="actions"><button type="button" class="primary" data-action="backup">Save backup file</button>
    <button type="button" data-action="snooze">Remind me tomorrow</button></div>`;
}

/* ---------- dialogs ---------- */

const QUICK_AMOUNTS = [20, 50, 100, 500, 1000];

function openDialog(html) {
  dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
const problem = (message, field) => {
  $('.error', dialog).textContent = message;
  field?.focus();
};

function confirmDialog({ title, body, action, danger, run }) {
  openDialog(`<form class="form" data-form="confirm"><h2 id="dialog-title">${esc(title)}</h2>${body}
    <p class="error" role="alert"></p>
    <div class="actions end"><button type="button" data-action="close">Cancel</button>
    <button class="${danger ? 'danger' : 'primary'}">${esc(action)}</button></div></form>`);
  submitters.confirm = run;
}

function accountDialog(a) {
  openDialog(`<form class="form" data-form="account" data-id="${a?.id ?? ''}" novalidate>
    <h2 id="dialog-title">${a ? 'Edit account' : 'Add account'}</h2>
    <label>Name<input name="name" maxlength="60" autocomplete="off" placeholder="Emergency fund" value="${esc(a?.name ?? '')}"></label>
    <label>Labels <small>Optional, separated by commas</small><input name="labels" autocomplete="off" autocapitalize="off" placeholder="bank, long term" value="${esc(a?.labels.join(', ') ?? '')}"></label>
    ${a ? '' : `<label>Current balance <small>Optional</small><input name="opening" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>`}
    <fieldset><legend>Colour</legend><div class="colors">${core.COLORS.map((c, i) => `<label><input type="radio" name="color" value="${c}"${(a ? a.color === c : i === S.accounts.length % core.COLORS.length) ? ' checked' : ''}><span class="swatch c-${c}"></span><span class="sr">${c}</span></label>`).join('')}</div></fieldset>
    <p class="error" role="alert"></p>
    <div class="actions end">${a ? `<button type="button" class="quiet-danger" data-action="delete-account" data-id="${a.id}">Delete</button>` : ''}
      <button type="button" data-action="close">Cancel</button><button class="primary">${a ? 'Save changes' : 'Add account'}</button></div></form>`);
}

function entryDialog(tx, accountId) {
  const now = `${core.toDay()}T${core.toTime()}`;
  const t = tx ?? { type: 'deposit', accountId, date: core.toDay(), time: core.toTime(), note: '' };
  const options = (sel) => S.accounts.map((a) => `<option value="${a.id}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  const other = t.toAccountId ?? S.accounts.find((a) => a.id !== (t.accountId ?? S.accounts[0].id))?.id;
  const types = S.accounts.length > 1 ? ['deposit', 'withdrawal', 'transfer'] : ['deposit', 'withdrawal'];
  openDialog(`<form class="form" data-form="entry" data-id="${tx?.id ?? ''}" data-type="${t.type}" novalidate>
    <h2 id="dialog-title">${tx ? 'Edit entry' : 'Add entry'}</h2>
    ${t.type === 'opening' ? '<p>Opening balance</p>' : `<fieldset><legend class="sr">Type</legend><div class="seg">${types.map((k) => `<label><input type="radio" name="type" value="${k}"${k === t.type ? ' checked' : ''}><span>${kind[k]}</span></label>`).join('')}</div></fieldset>`}
    <label>Amount (${S.settings.currency})<input class="big" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx ? core.amountToInput(tx.amount) : ''}"></label>
    <div class="quick" role="group" aria-label="Add to amount">${QUICK_AMOUNTS.map((n) => `<button type="button" data-action="quick-amount" data-value="${n}" aria-label="Add ${n}">${n}</button>`).join('')}</div>
    <label><span class="from">${t.type === 'transfer' ? 'From' : 'Account'}</span><select name="accountId">${options(t.accountId)}</select></label>
    ${types.length > 2 ? `<label class="to">To<select name="toAccountId">${options(other)}</select></label>` : ''}
    <label>Date and time<input type="datetime-local" name="when" max="${now}" value="${t.date}T${t.time ?? '00:00'}"></label>
    <label>Note <small>Optional</small><input name="note" maxlength="120" autocomplete="off" value="${esc(t.note)}"></label>
    <p class="error" role="alert"></p>
    <div class="actions end">${tx ? `<button type="button" class="quiet-danger" data-action="delete-entry" data-id="${tx.id}">Delete</button>` : ''}
      <button type="button" data-action="close">Cancel</button><button class="primary">${tx ? 'Save changes' : 'Add entry'}</button></div></form>`);
  $('[name=amount]', dialog).focus();
}

const submitters = {
  async account(form) {
    const id = form.dataset.id;
    const el = form.elements;
    const name = el.name.value.trim();
    if (!name) return problem('Give the account a name.', el.name);
    if (S.accounts.some((a) => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) {
      return problem('Another account already has this name.', el.name);
    }
    const openingText = el.opening?.value.trim() ?? '';
    const opening = /^0*(\.0*)?$/.test(openingText) ? 0 : core.parseAmount(openingText);
    if (opening === null) return problem('Enter the balance as a number, for example 1500.50.', el.opening);
    const fields = { name, labels: core.cleanLabels(el.labels.value.split(',')), color: el.color.value };
    const newAccountId = newId();
    const ok = await save((s) => {
      if (id) return void Object.assign(s.accounts.find((a) => a.id === id) ?? {}, fields);
      const now = Date.now();
      s.accounts.push({ id: newAccountId, ...fields, createdAt: now });
      if (opening) s.txs.push({ id: newId(), type: 'opening', accountId: newAccountId, amount: opening, date: core.toDay(), note: '', createdAt: now });
    }, { message: id ? 'Account updated.' : `${name} added.` });
    if (!ok) return problem('Not saved. Your device may be out of storage.');
    dialog.close();
    // Ask the browser not to evict our data when storage runs low.
    if (!id) navigator.storage?.persist?.().catch(() => {});
  },
  async entry(form) {
    const id = form.dataset.id;
    const el = form.elements;
    const type = el.type?.value ?? 'opening';
    const amount = core.parseAmount(el.amount.value);
    if (!amount) return problem('Enter an amount above zero, for example 1500.50.', el.amount);
    const [day, clockText = ''] = el.when.value.split('T');
    const time = clockText.slice(0, 5);
    if (!core.isDay(day) || !core.isTime(time)) return problem('Choose a date and time.', el.when);
    if (`${day}T${time}` > `${core.toDay()}T${core.toTime()}`) return problem('The date and time cannot be in the future.', el.when);
    const accountId = el.accountId.value;
    const toAccountId = type === 'transfer' ? el.toAccountId.value : undefined;
    if (toAccountId === accountId) return problem('Choose two different accounts.', el.toAccountId);
    const old = S.txs.find((t) => t.id === id);
    // An entry that never had a time keeps none unless one was picked.
    const noTime = old && !old.time && time === '00:00';
    const tx = {
      id: id || newId(), type, accountId, ...(toAccountId && { toAccountId }),
      amount, date: day, ...(!noTime && { time }), note: el.note.value.trim(), createdAt: old?.createdAt ?? Date.now(),
    };
    const after = core.balanceOf([...S.txs.filter((t) => t.id !== id), tx], new Set([accountId]));
    if (after < 0 && form.dataset.overdraw !== `${accountId}${after}`) {
      form.dataset.overdraw = `${accountId}${after}`;
      return problem(`This leaves ${account(accountId).name} at ${money(after)}. Save again if that is right.`);
    }
    const ok = await save((s) => {
      // Another tab may have deleted an account while this form was open.
      if ([accountId, toAccountId].some((a) => a && !s.accounts.some((x) => x.id === a))) throw new Error('Account no longer exists');
      s.txs = [...s.txs.filter((t) => t.id !== id), tx];
    }, { message: id ? 'Entry updated.' : `${kind[type]} of ${money(amount)} added.` });
    if (ok) dialog.close();
    else problem('Not saved. Close this form and try again.');
  },
};

/* ---------- backup and restore ---------- */

const backupName = () => {
  const d = new Date();
  return `ipon-backup-${core.toDay(d)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`;
};
const backedUp = (count, message) => save((s) => core.noteBackup(s.meta, count), { message, counts: false });

async function backup() {
  const text = core.makeBackup(S);
  const count = S.meta.changes;
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({
        suggestedName: backupName(),
        types: [{ description: 'Ipon backup', accept: { 'application/json': ['.json'] } }],
      });
      const out = await handle.createWritable();
      await out.write(text);
      await out.close();
      return backedUp(count, 'Backup saved.');
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.warn('Save picker failed, downloading instead', err);
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: backupName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return backedUp(count, 'Backup sent to your downloads. Keep a copy somewhere safe.');
}

async function shareBackup() {
  const count = S.meta.changes;
  const file = new File([core.makeBackup(S)], backupName(), { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: 'Ipon backup' });
    await backedUp(count, 'Backup shared.');
  } catch (err) {
    if (err.name !== 'AbortError') toast('Sharing did not work here. Use Save backup file instead.');
  }
}

function chooseRestore() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      restoreDialog(core.readBackup(await input.files[0].text()));
    } catch (err) {
      toast(err.message);
    }
  });
  input.click();
}

function restoreDialog(next) {
  const total = (s) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: s.settings.currency, currencyDisplay: 'narrowSymbol' })
    .format(core.balanceOf(s.txs, new Set(s.accounts.map((a) => a.id))) / 100);
  const line = (s) => `${plural(s.accounts.length, 'account')}, ${plural(s.txs.length, 'entry', 'entries')}, ${total(s)}`;
  const when = next.meta.lastBackupAt ? new Date(next.meta.lastBackupAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : 'date unknown';
  confirmDialog({
    title: 'Restore this backup?',
    body: `<p><b>In the file</b> (${when})<br>${line(next)}</p>
      ${S.accounts.length ? `<p><b>In the app now, will be replaced</b><br>${line(S)}${S.meta.changes ? `<br>${plural(S.meta.changes, 'change')} not backed up` : ''}</p>` : ''}`,
    action: 'Restore',
    danger: S.accounts.length > 0,
    run: async () => {
      dialog.close();
      label = null;
      report.scope = 'all';
      if (await save(() => next, { message: 'Backup restored.', undo: true, counts: false })) location.hash = '#/';
    },
  });
}

/* ---------- events ---------- */

const actions = {
  'new-account': () => accountDialog(),
  'edit-account': (d) => accountDialog(account(d.id)),
  'new-entry': (d) => {
    const [page, id] = route();
    entryDialog(null, d.account ?? (page === 'account' ? id : undefined));
  },
  'edit-entry': (d) => entryDialog(S.txs.find((t) => t.id === d.id)),
  'delete-entry': async (d) => {
    dialog.close();
    await save((s) => { s.txs = s.txs.filter((t) => t.id !== d.id); }, { message: 'Entry deleted.', undo: true });
  },
  'delete-account': (d) => {
    const a = account(d.id);
    const count = S.txs.filter((t) => core.touches(t, new Set([a.id]))).length;
    confirmDialog({
      title: `Delete ${a.name}?`,
      body: `<p>${count ? `This removes the account and its ${plural(count, 'entry', 'entries')}. Transfers stay in the other account as deposits or withdrawals.` : 'This account has no entries.'}</p>`,
      action: 'Delete account',
      danger: true,
      run: async () => {
        dialog.close();
        if (await save((s) => core.removeAccount(s, a.id), { message: `${a.name} deleted.`, undo: true })) location.hash = '#/';
      },
    });
  },
  // Taps add up, like counting out bills.
  'quick-amount': (d) => {
    const input = $('[name=amount]', dialog);
    const total = (core.parseAmount(input.value) ?? 0) + Number(d.value) * 100;
    input.value = core.amountToInput(total).replace(/\.00$/, '');
    $('.error', dialog).textContent = '';
  },
  close: () => dialog.close(),
  'filter-label': (d) => { label = d.label || null; render(); },
  more: () => { ledgerLimit += 100; render(); },
  mode: (d) => { report.mode = d.mode; render(); },
  step: (d) => {
    const key = report.mode === 'daily' ? 'day' : 'month';
    report[key] = core.shiftPeriod(report[key], Number(d.by));
    render();
  },
  'toggle-day': (d) => {
    if (!report.open.delete(d.key)) report.open.add(d.key);
    render();
  },
  'open-month': (d) => {
    Object.assign(report, { mode: 'daily', day: d.key });
    render();
    $('#mode-daily').focus({ preventScroll: true });
    scrollTo(0, 0);
  },
  backup,
  share: shareBackup,
  restore: chooseRestore,
  snooze: () => save((s) => { s.meta.snoozeUntil = Date.now() + core.DAY; }, { counts: false }),
  toast: () => { const run = toastAction; hideToast(); run?.(); },
  install: async () => {
    const e = installEvent;
    installEvent = null;
    await e?.prompt();
    render();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el) actions[el.dataset.action]?.(el.dataset);
});
dialog.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.busy) return; // ignore double taps while saving
  form.dataset.busy = '1';
  try {
    await submitters[form.dataset.form](form);
  } finally {
    delete form.dataset.busy;
  }
});
document.addEventListener('change', (e) => {
  const { id, value, name } = e.target;
  if (name === 'type') {
    e.target.form.dataset.type = value;
    $('.from', dialog).textContent = value === 'transfer' ? 'From' : 'Account';
  }
  if (name === 'theme' || name === 'mode') window.iponTheme.set({ [name]: value });
  if (id === 'scope') { report.scope = value; render(); }
  if (id === 'every') save((s) => { s.settings.backupEvery = Number(value); }, { counts: false });
  if (id === 'currency') save((s) => { s.settings.currency = value; });
});
addEventListener('hashchange', () => {
  ledgerLimit = 100;
  render();
  scrollTo(0, 0);
  main.focus({ preventScroll: true });
});
let lastWidth = innerWidth;
addEventListener('resize', () => {
  if (innerWidth === lastWidth) return;
  lastWidth = innerWidth;
  if (route()[0] === 'reports') requestAnimationFrame(render);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderReminder();
});
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (route()[0] === 'settings') render();
});
addEventListener('appinstalled', () => {
  installEvent = null;
  render();
});
store.onExternalChange(async () => {
  S = await store.read();
  render();
});

/* ---------- start ---------- */

try {
  S = await store.read();
  render();
} catch (err) {
  console.error(err);
  main.innerHTML = `<section class="empty"><h1>Your savings could not be opened</h1>
    <p>This browser is blocking storage on this device. Leave private browsing or allow site data, then reload.</p></section>`;
}

if ('serviceWorker' in navigator) {
  const hadWorker = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (worker) => toast('A new version of Ipon is ready.', { text: 'Update', run: () => worker.postMessage('update') }, true);
    if (reg.waiting && hadWorker) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
  }).catch((err) => console.warn('Offline mode is unavailable', err));
}
