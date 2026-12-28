// Pure logic: money, dates, balances, reports, backup format. No DOM, no storage.
// All amounts are integers in hundredths (centavos) so sums never drift.

export const APP_ID = 'ipon-savings-tracker';
export const BACKUP_VERSION = 1;
export const DAY = 86400000;
export const CHANGES_BEFORE_PROMPT = 25;
export const COLORS = ['blue', 'yellow', 'green', 'violet', 'red', 'orange'];
// Only currencies with two decimal places, because amounts are stored in hundredths.
export const CURRENCIES = ['PHP', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'HKD', 'AED', 'SAR'];
export const TX_TYPES = ['deposit', 'withdrawal', 'transfer', 'opening'];
export const REMINDER_DAYS = [3, 7, 14, 30, 0];
const MAX_AMOUNT = 99_999_999_999_99;

export const emptyState = () => ({
  accounts: [],
  txs: [],
  settings: { currency: 'PHP', backupEvery: 7 },
  meta: { lastBackupAt: null, changes: 0, dirtySince: null, snoozeUntil: null },
});

/* ---------- money ---------- */

/** "1,234.5" -> 123450. Returns null when the text is not a valid positive amount. */
export function parseAmount(text) {
  const s = String(text).replace(/[₱$€£\s]/g, '');
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.replace(/,/g, '').split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents > 0 && cents <= MAX_AMOUNT ? cents : null;
}

export const amountToInput = (cents) => (cents / 100).toFixed(2);

/* ---------- dates (local calendar days as YYYY-MM-DD) ---------- */

const pad = (n) => String(n).padStart(2, '0');
export const toDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayToDate = (day) => {
  const [y, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const isDay = (s) =>
  typeof s === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(s) && toDay(dayToDate(s)) === s;

export const toTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Move a "YYYY-MM" (daily report) or "YYYY" (monthly report) period by n steps. */
export function shiftPeriod(period, n) {
  if (period.length === 4) return String(Number(period) + n);
  const [y, m] = period.split('-').map(Number);
  return toDay(new Date(y, m - 1 + n, 1)).slice(0, 7);
}

/* ---------- balances ---------- */

/** What one entry does to a group of accounts. Transfers inside the group cancel out. */
export function effect(tx, ids) {
  const e = { in: 0, out: 0, opening: 0 };
  const from = ids.has(tx.accountId);
  if (tx.type === 'transfer') {
    const to = ids.has(tx.toAccountId);
    if (from && !to) e.out = tx.amount;
    if (to && !from) e.in = tx.amount;
  } else if (from) {
    if (tx.type === 'deposit') e.in = tx.amount;
    else if (tx.type === 'withdrawal') e.out = tx.amount;
    else e.opening = tx.amount;
  }
  return e;
}
export const touches = (tx, ids) =>
  ids.has(tx.accountId) || (tx.type === 'transfer' && ids.has(tx.toAccountId));
const net = (e) => e.in - e.out + e.opening;
export const netOf = (tx, ids) => net(effect(tx, ids));
export const balanceOf = (txs, ids) => txs.reduce((sum, t) => sum + netOf(t, ids), 0);

// Entries saved without a time (opening balances, older data) come first in their day.
const stamp = (t) => `${t.date} ${t.time ?? ''}`;
export const byTime = (a, b) => {
  const [x, y] = [stamp(a), stamp(b)];
  return x < y ? -1 : x > y ? 1 : a.createdAt - b.createdAt;
};

/** Entries for one account, newest first, each with the balance after it. */
export function ledger(txs, accountId) {
  const ids = new Set([accountId]);
  let balance = 0;
  return txs
    .filter((t) => touches(t, ids))
    .sort(byTime)
    .map((tx) => {
      const amount = netOf(tx, ids);
      balance += amount;
      return { tx, amount, balance };
    })
    .reverse();
}

/** Remove an account without changing other accounts' balances. */
export function removeAccount(state, id) {
  const name = state.accounts.find((a) => a.id === id)?.name ?? 'deleted account';
  state.accounts = state.accounts.filter((a) => a.id !== id);
  state.txs = state.txs.flatMap((t) => {
    if (t.type !== 'transfer') return t.accountId === id ? [] : [t];
    if (t.accountId !== id && t.toAccountId !== id) return [t];
    const { toAccountId, ...rest } = t;
    const incoming = t.accountId === id;
    return [{
      ...rest,
      type: incoming ? 'deposit' : 'withdrawal',
      accountId: incoming ? toAccountId : t.accountId,
      note: t.note || `Transfer ${incoming ? 'from' : 'to'} ${name}`,
    }];
  });
}

/* ---------- reports ---------- */

/**
 * Daily report: period "YYYY-MM", one bucket per day.
 * Monthly report: period "YYYY", one bucket per month.
 */
export function buildReport(txs, ids, period, today = toDay()) {
  const daily = period.length === 7;
  const count = daily ? new Date(Number(period.slice(0, 4)), Number(period.slice(5)), 0).getDate() : 12;
  const buckets = Array.from({ length: count }, (_, i) => {
    const key = `${period}-${pad(i + 1)}`;
    return { key, in: 0, out: 0, opening: 0, balance: 0, txs: [], future: key > today.slice(0, key.length) };
  });
  let start = 0;
  for (const tx of [...txs].sort(byTime)) {
    if (!touches(tx, ids)) continue;
    const p = tx.date.slice(0, period.length);
    if (p > period) continue;
    const e = effect(tx, ids);
    if (p < period) {
      start += net(e);
      continue;
    }
    const b = buckets[Number(daily ? tx.date.slice(8) : tx.date.slice(5, 7)) - 1];
    b.in += e.in;
    b.out += e.out;
    b.opening += e.opening;
    b.txs.push(tx);
  }
  const total = { in: 0, out: 0, opening: 0, start, end: start };
  for (const b of buckets) {
    total.in += b.in;
    total.out += b.out;
    total.opening += b.opening;
    total.end += net(b);
    b.balance = total.end;
  }
  return { daily, period, buckets, total, rows: buckets.filter((b) => b.txs.length) };
}

/** Round axis ticks covering [min, max], always including zero. */
export function niceTicks(min, max, target = 4) {
  min = Math.min(0, min);
  max = Math.max(0, max);
  if (min === max) max = 100;
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((m) => m * mag >= raw) * mag;
  const ticks = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) ticks.push(i * step + 0); // + 0 turns -0 into 0
  return ticks;
}

/* ---------- backup ---------- */

export function noteChange(meta, now = Date.now()) {
  meta.changes += 1;
  meta.dirtySince ??= now;
}

/** Mark `saved` changes as backed up; anything recorded while saving stays pending. */
export function noteBackup(meta, saved, now = Date.now()) {
  meta.lastBackupAt = now;
  meta.changes = Math.max(0, meta.changes - saved);
  meta.dirtySince = meta.changes ? now : null;
  meta.snoozeUntil = null;
}

export function backupDue(meta, everyDays, now = Date.now()) {
  if (!everyDays || !meta.changes) return false;
  if (meta.snoozeUntil && now < meta.snoozeUntil) return false;
  return meta.changes >= CHANGES_BEFORE_PROMPT || now - meta.dirtySince >= everyDays * DAY;
}

export const makeBackup = (state, now = new Date()) =>
  JSON.stringify({
    app: APP_ID,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    accounts: state.accounts,
    txs: state.txs,
    settings: state.settings,
  }, null, 2);

/** Validate backup text and return a clean state. Throws an Error with a readable message. */
export function readBackup(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a readable backup. Choose a .json file saved from Ipon.');
  }
  if (raw?.app !== APP_ID || !Array.isArray(raw.accounts) || !Array.isArray(raw.txs)) {
    throw new Error('This file was not made by Ipon. Choose a .json file saved from the Backup page.');
  }
  if (!(raw.version <= BACKUP_VERSION)) {
    throw new Error('This backup comes from a newer version of Ipon. Update the app, then try again.');
  }
  const damaged = (what) => new Error(`This backup is damaged (${what}). Nothing was changed.`);
  const seen = new Set();
  const checkId = (id, what) => {
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || seen.has(id)) throw damaged(what);
    seen.add(id);
    return id;
  };
  const time = (v) => (Number.isFinite(v) ? v : 0);
  const accounts = raw.accounts.map((a, i) => {
    const what = `account ${i + 1}`;
    const id = checkId(a?.id, what);
    if (typeof a.name !== 'string' || !a.name.trim()) throw damaged(what);
    return {
      id,
      name: a.name.trim().slice(0, 60),
      labels: cleanLabels(Array.isArray(a.labels) ? a.labels.map(String) : []),
      color: COLORS.includes(a.color) ? a.color : COLORS[0],
      createdAt: time(a.createdAt),
    };
  });
  const accountIds = new Set(accounts.map((a) => a.id));
  const txs = raw.txs.map((t, i) => {
    const what = `entry ${i + 1}`;
    const id = checkId(t?.id, what);
    const transfer = t.type === 'transfer';
    if (
      !TX_TYPES.includes(t.type) || !accountIds.has(t.accountId) || !isDay(t.date) || (t.time !== undefined && !isTime(t.time)) ||
      !Number.isSafeInteger(t.amount) || t.amount <= 0 || t.amount > MAX_AMOUNT ||
      (transfer && (!accountIds.has(t.toAccountId) || t.toAccountId === t.accountId))
    ) throw damaged(what);
    return {
      id,
      type: t.type,
      accountId: t.accountId,
      ...(transfer && { toAccountId: t.toAccountId }),
      amount: t.amount,
      date: t.date,
      ...(t.time && { time: t.time }),
      note: typeof t.note === 'string' ? t.note.slice(0, 120) : '',
      createdAt: time(t.createdAt),
    };
  });
  const state = emptyState();
  const exportedAt = Date.parse(raw.exportedAt) || null;
  state.accounts = accounts;
  state.txs = txs;
  if (CURRENCIES.includes(raw.settings?.currency)) state.settings.currency = raw.settings.currency;
  if (REMINDER_DAYS.includes(raw.settings?.backupEvery)) state.settings.backupEvery = raw.settings.backupEvery;
  state.meta.lastBackupAt = exportedAt;
  return state;
}

/** Trim, drop blanks and case-insensitive repeats. */
export function cleanLabels(list) {
  const out = new Map();
  for (const item of list) {
    const label = item.trim().slice(0, 30);
    if (label && !out.has(label.toLowerCase())) out.set(label.toLowerCase(), label);
  }
  return [...out.values()];
}
