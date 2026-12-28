import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';

let n = 0;
const tx = (type, accountId, amount, date, extra = {}) =>
  ({ id: `t${++n}`, type, accountId, amount, date, note: '', createdAt: n, ...extra });
const account = (id) => ({ id, name: id.toUpperCase(), labels: [], color: 'blue', createdAt: 0 });
const all = new Set(['a', 'b']);
const sample = () => [
  tx('opening', 'a', 100000, '2026-01-31'),
  tx('deposit', 'a', 5010, '2026-02-01'),
  tx('withdrawal', 'a', 1005, '2026-02-01'),
  tx('transfer', 'a', 20000, '2026-02-28', { toAccountId: 'b' }),
  tx('deposit', 'b', 700, '2026-03-01'),
];

test('parseAmount', () => {
  assert.equal(c.parseAmount('1,234.5'), 123450);
  assert.equal(c.parseAmount('₱ 0.29'), 29);
  assert.equal(c.parseAmount('1234567.89'), 123456789);
  for (const bad of ['', '0', '-5', '1,23', '1.234', 'abc', '1e5', '.']) assert.equal(c.parseAmount(bad), null, bad);
});

test('dates', () => {
  assert.ok(c.isDay('2028-02-29'));
  assert.ok(!c.isDay('2026-02-29'));
  assert.ok(!c.isDay('2026-2-1'));
  assert.equal(c.shiftPeriod('2026-01', -1), '2025-12');
  assert.equal(c.shiftPeriod('2026', 1), '2027');
});

test('balances and transfers', () => {
  const txs = sample();
  assert.equal(c.balanceOf(txs, new Set(['a'])), 84005);
  assert.equal(c.balanceOf(txs, new Set(['b'])), 20700);
  assert.equal(c.balanceOf(txs, all), 104705);
  const l = c.ledger(txs, 'a');
  assert.equal(l[0].balance, 84005);
  assert.equal(l.at(-1).balance, 100000);
});

test('daily report', () => {
  const r = c.buildReport(sample(), all, '2026-02', '2026-02-10');
  assert.equal(r.buckets.length, 28);
  assert.deepEqual(r.total, { in: 5010, out: 1005, opening: 0, start: 100000, end: 104005 });
  assert.equal(r.rows.length, 2);
  assert.equal(r.buckets[9].future, false);
  assert.equal(r.buckets[10].future, true);
  const one = c.buildReport(sample(), new Set(['a']), '2026-02');
  assert.equal(one.total.out, 21005);
});

test('monthly report', () => {
  const r = c.buildReport(sample(), all, '2026', '2026-12-28');
  assert.equal(r.buckets[0].opening, 100000);
  assert.deepEqual(r.buckets.slice(0, 4).map((b) => b.balance), [100000, 104005, 104705, 104705]);
  assert.equal(r.total.in, 5710);
});

test('removing an account keeps other balances', () => {
  const s = { ...c.emptyState(), accounts: [account('a'), account('b')], txs: sample() };
  c.removeAccount(s, 'a');
  assert.equal(c.balanceOf(s.txs, new Set(['b'])), 20700);
  assert.ok(s.txs.every((t) => t.accountId === 'b' && !t.toAccountId));
});

test('backup round trip and rejection', () => {
  const s = { ...c.emptyState(), accounts: [account('a'), account('b')], txs: sample() };
  const back = c.readBackup(c.makeBackup(s));
  assert.deepEqual(back.accounts, s.accounts);
  assert.deepEqual(back.txs, s.txs);
  assert.throws(() => c.readBackup('nope'), /not a readable/);
  assert.throws(() => c.readBackup('{}'), /not made by/);
  const broken = (change) => {
    const raw = JSON.parse(c.makeBackup(s));
    change(raw);
    return () => c.readBackup(JSON.stringify(raw));
  };
  assert.throws(broken((r) => { r.version = 99; }), /newer/);
  assert.throws(broken((r) => { r.txs[1].amount = 1.5; }), /entry 2/);
  assert.throws(broken((r) => { r.txs[1].accountId = 'zz'; }), /entry 2/);
  assert.throws(broken((r) => { r.accounts[0].id = '"><img>'; }), /account 1/);
  assert.throws(broken((r) => { r.txs[0] = null; }), /entry 1/);
});

test('time of day', () => {
  const late = tx('deposit', 'a', 300, '2026-02-01', { time: '18:30' });
  const early = tx('withdrawal', 'a', 100, '2026-02-01', { time: '08:05' });
  const none = tx('opening', 'a', 500, '2026-02-01');
  const l = c.ledger([late, early, none], 'a');
  assert.deepEqual(l.map((r) => r.balance), [700, 400, 500]);
  const s = { ...c.emptyState(), accounts: [account('a')], txs: [late, early, none] };
  assert.deepEqual(c.readBackup(c.makeBackup(s)).txs, s.txs);
  late.time = '25:00';
  assert.throws(() => c.readBackup(c.makeBackup(s)), /entry 1/);
});

test('backup reminder', () => {
  const { meta } = c.emptyState();
  assert.equal(c.backupDue(meta, 7, 0), false);
  c.noteChange(meta, 1000);
  assert.equal(c.backupDue(meta, 7, 1000), false);
  assert.equal(c.backupDue(meta, 7, 1000 + 7 * c.DAY), true);
  assert.equal(c.backupDue(meta, 0, 1000 + 70 * c.DAY), false);
  meta.snoozeUntil = 9 * c.DAY;
  assert.equal(c.backupDue(meta, 7, 8 * c.DAY), false);
  c.noteBackup(meta, 1, 10 * c.DAY);
  assert.equal(c.backupDue(meta, 7, 100 * c.DAY), false);
  for (let i = 0; i < 25; i++) c.noteChange(meta, 0);
  assert.equal(c.backupDue(meta, 7, 0), true);
});

test('ticks and labels', () => {
  assert.deepEqual(c.niceTicks(0, 100), [0, 50, 100]);
  assert.ok(Object.is(c.niceTicks(-0, 100)[0], 0));
  assert.ok(c.niceTicks(-30, 90)[0] <= -30);
  assert.deepEqual(c.cleanLabels([' Travel', 'travel', '', 'Bank']), ['Travel', 'Bank']);
});
