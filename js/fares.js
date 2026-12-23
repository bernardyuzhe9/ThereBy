// Adult fares. Consecutive trains by one operator cost one fare from where you tap in to where you tap out.
const OPS = { 'Rapid KL': 'rapid', KTM: 'ktm', ERL: 'erl' };
const NAMES = { rapid: 'Rapid KL', ktm: 'KTM Komuter', erl: 'KLIA trains' };

export class Fares {
  constructor(net, data) {
    this.net = net; this.data = data;
    this.index = Object.fromEntries(['rapid', 'ktm', 'erl'].map((k) => [k, Object.fromEntries(data[k].ids.map((id, i) => [id, i]))]));
  }
  cell(op, table, a, b) {
    const i = this.index[op][a], j = this.index[op][b];
    return i === undefined || j === undefined ? null : table[Math.max(i, j)][Math.min(i, j)];
  }
  /** Interchanges the operator prices at the minimum fare are inside the gates; the others mean tapping out. */
  inside(a, b) { return a === b || this.cell('rapid', this.data.rapid.cashless, a, b) === 8; }

  ktm(a, b) {
    const t = this.data.ktm, near = (s) => t.between[s] ?? [s];
    const all = near(a).flatMap((x) => near(b).map((y) => this.cell('ktm', t.cashless, x, y)));
    if (all.includes(null)) return null;
    // Stations opened after the table was printed: use the dearer neighbour and say it is approximate.
    return { rm: Math.max(...all) / 10, approx: all.length > 1 };
  }
  one(op, a, b, date) {
    if (op === 'ktm') return this.ktm(a, b);
    if (op === 'erl') { const v = this.cell('erl', this.data.erl.periods.findLast((p) => p.from <= date).adult, a, b); return v === null ? null : { rm: v }; }
    const v = this.cell('rapid', this.data.rapid.cashless, a, b);
    return v === null ? null : { rm: v / 10, cash: this.cell('rapid', this.data.rapid.cash, a, b) / 10 };
  }

  /** { parts: [{label, from, to, rm, cash?, approx?}], total, approx, partial }. rm is null where no fare is published. */
  price(journey) {
    const groups = [];
    for (const r of journey.rides) {
      const line = this.net.lines[r.line], stops = this.net.patterns[r.pattern].stops, a = stops[r.i], b = stops[r.j];
      const op = line.book || ['KTN', 'KTI', 'KTS'].includes(r.line) ? null : OPS[line.op], g = groups.at(-1);
      if (g && op && g.op === op && (op === 'rapid' ? this.inside(g.to, a) : g.to === a)) g.to = b;
      else groups.push({ op, line: r.line, from: a, to: b });
    }
    const parts = groups.map((g) => ({ label: g.op ? NAMES[g.op] : line(this.net, g.line), id: g.op ? null : g.line, op: g.op, from: g.from, to: g.to, ...(g.op && this.one(g.op, g.from, g.to, journey.date)) })).map((p) => ({ rm: null, ...p }));
    const known = parts.filter((p) => p.rm !== null);
    return { parts, total: Math.round(known.reduce((a, p) => a + p.rm, 0) * 100) / 100, approx: parts.some((p) => p.approx), partial: known.length < parts.length };
  }
}
const line = (net, id) => net.lines[id].name;
export const rm = (v) => `RM${v.toFixed(2)}`;
