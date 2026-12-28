// Two small SVG charts for the reports page. Values are in hundredths.
import { niceTicks } from './core.js';

const PAD = { top: 12, right: 10, bottom: 24, left: 50 };
const axisNumber = (v) => {
  const peso = v / 100;
  return Math.abs(peso) >= 10000
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(peso)
    : peso.toLocaleString('en', { maximumFractionDigits: 2 });
};

function frame(width, height, min, max, buckets, label) {
  const ticks = niceTicks(min, max);
  const lo = ticks[0];
  const hi = ticks.at(-1);
  const plotH = height - PAD.top - PAD.bottom;
  const band = (width - PAD.left - PAD.right) / buckets.length;
  const y = (v) => PAD.top + ((hi - v) / (hi - lo)) * plotH;
  const x = (i) => PAD.left + band * (i + 0.5);
  const every = Math.ceil(28 / band);
  const grid = ticks.map((t) =>
    `<line class="${t === 0 ? 'zero' : 'grid'}" x1="${PAD.left}" x2="${width - PAD.right}" y1="${y(t)}" y2="${y(t)}"/>
     <text x="${PAD.left - 8}" y="${y(t) + 4}" text-anchor="end">${axisNumber(t)}</text>`).join('');
  const names = buckets.map((b, i) =>
    i % every ? '' : `<text x="${x(i)}" y="${height - 6}" text-anchor="middle">${label(b)}</text>`).join('');
  return { x, y, band, axes: grid + names, bottom: height - PAD.bottom };
}

/** Column rounded at the data end and square on the baseline. */
function column(x, w, y0, y1, cls) {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return '';
  const r = Math.min(4, w / 2, h);
  const s = y1 < y0 ? 1 : -1;
  return `<path class="${cls}" d="M${x} ${y0}V${y1 + s * r}Q${x} ${y1} ${x + r} ${y1}H${x + w - r}Q${x + w} ${y1} ${x + w} ${y1 + s * r}V${y0}Z"/>`;
}

function mount(el, height, name, draw, buckets, tip) {
  const width = Math.max(260, el.clientWidth);
  const { body, f, pointer } = draw(width, height);
  el.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${name}">
    <line class="cross" y1="${PAD.top}" y2="${f.bottom}" visibility="hidden"/>${f.axes}${body}</svg><div class="tip" hidden></div>`;
  const svg = el.firstElementChild;
  const box = el.lastElementChild;
  const cross = svg.querySelector('.cross');
  const hide = () => {
    box.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  };
  const show = (ev) => {
    const px = ev.clientX - svg.getBoundingClientRect().left;
    const i = Math.min(buckets.length - 1, Math.max(0, Math.floor((px - PAD.left) / f.band)));
    if (pointer && !pointer(buckets[i])) return hide();
    box.innerHTML = tip(buckets[i]);
    box.hidden = false;
    cross.setAttribute('visibility', 'visible');
    cross.setAttribute('x1', f.x(i));
    cross.setAttribute('x2', f.x(i));
    const left = f.x(i) + 12 + box.offsetWidth > width ? f.x(i) - 12 - box.offsetWidth : f.x(i) + 12;
    box.style.left = `${Math.max(0, left)}px`;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hide());
}

export function flowChart(el, report, label, tip) {
  const { buckets } = report;
  mount(el, 220, 'Money in and money out for each period. The same figures are in the table below.', (w, h) => {
    const f = frame(w, h, -Math.max(...buckets.map((b) => b.out)), Math.max(...buckets.map((b) => b.in)), buckets, label);
    const bw = Math.min(24, Math.max(3, f.band - 4));
    const body = buckets.map((b, i) =>
      column(f.x(i) - bw / 2, bw, f.y(0), f.y(b.in), 'in') +
      column(f.x(i) - bw / 2, bw, f.y(0), f.y(-b.out), 'out')).join('');
    return { f, body };
  }, buckets, tip);
}

export function balanceChart(el, report, label, tip) {
  const { buckets } = report;
  const known = buckets.filter((b) => !b.future || b.txs.length);
  mount(el, 180, 'Balance at the end of each period. The same figures are in the table below.', (w, h) => {
    const values = known.map((b) => b.balance);
    const f = frame(w, h, Math.min(0, ...values), Math.max(0, ...values), buckets, label);
    if (!known.length) return { f, body: '', pointer: () => false };
    const pts = known.map((b) => [f.x(buckets.indexOf(b)), f.y(b.balance)]);
    const line = pts.map((p) => p.join(' ')).join('L');
    const [ex, ey] = pts.at(-1);
    const body = `<path class="wash" d="M${pts[0][0]} ${f.y(0)}L${line}L${ex} ${f.y(0)}Z"/>
      <path class="line" d="M${line}"/><circle class="end" cx="${ex}" cy="${ey}" r="5"/>`;
    return { f, body, pointer: (b) => known.includes(b) };
  }, buckets, tip);
}
