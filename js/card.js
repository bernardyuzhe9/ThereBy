// Draws a trip as a picture that can be sent in any chat. Knows nothing about the app: it only draws what it is given.
const W = 1080, PAD = 72, FONT = '"Mona Sans", system-ui, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const INK = '#14171a', GREY = '#59616a', PALE = '#adb5bd';
/** `d`: date, from, to, lead, time, ampm, leave, bar [{color, size}], facts [[label, value]], rides [{color, ink, at, time, line, info}], end {at, time}, foot [text, address]. */
export async function drawCard(d) {
  await Promise.all([300, 500, 600].map((w) => document.fonts.load(`${w} 40px "Mona Sans"`))).catch(() => {});
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d');
  const font = (size, weight = 500) => { c.font = `${weight} ${size}px ${FONT}`; };
  const text = (s, x, y, size, color, weight, align = 'left') => { font(size, weight); c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); return c.measureText(s).width; };
  const fit = (s, max, size, weight) => { font(size, weight); if (c.measureText(s).width <= max) return s; const a = [...s]; while (a.length && c.measureText(a.join('') + '…').width > max) a.pop(); return a.join('').trimEnd() + '…'; };
  /** Breaks at spaces, or anywhere for text without them, over at most two lines. */
  const wrap = (s, max, size, weight) => {
    font(size, weight);
    if (c.measureText(s).width <= max) return [s];
    const words = s.match(/\S+\s*|\s+/g) ?? [s]; let a = '';
    while (words.length && c.measureText((a + words[0]).trimEnd()).width <= max) a += words.shift();
    return a ? [a.trimEnd(), fit(words.join(''), max, size, weight)] : [fit(s, max, size, weight)];
  };
  const pill = (x, y, w, h, r, color) => { c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
  const inner = W - PAD * 2, title = [...wrap(d.from, inner - 60, 54, 600), ...wrap(d.to, inner - 60, 54, 600)], split = wrap(d.from, inner - 60, 54, 600).length;
  const heroTop = 176 + title.length * 68 + 40, heroH = 560, stepsTop = heroTop + heroH + 84, ROW = 142;
  const H = stepsTop + (d.rides.length ? d.rides.length * ROW + 64 : -40) + 120;
  canvas.width = W; canvas.height = H; c.textBaseline = 'alphabetic';
  c.fillStyle = '#eceef0'; c.fillRect(0, 0, W, H);
  // Brand and date
  pill(PAD, 60, 64, 64, 15, INK);
  c.save(); c.translate(PAD, 60); c.strokeStyle = '#fff'; c.lineWidth = 5; c.lineCap = 'round'; c.stroke(new Path2D('M18 46h13a11 11 0 0 0 11-11V25'));
  c.lineWidth = 4; c.fillStyle = INK; c.beginPath(); c.arc(17, 46, 5, 0, 7); c.fill(); c.stroke(); c.fillStyle = '#fff'; c.beginPath(); c.arc(42, 19, 8, 0, 7); c.fill(); c.restore();
  text('ThereBy', PAD + 82, 104, 38, INK, 600); text(d.date, W - PAD, 104, 32, GREY, 500, 'right');
  // From and to, joined like a line on a map
  const y0 = 220, dot = (y, solid) => { c.beginPath(); c.arc(PAD + 14, y, 12, 0, 7); c.fillStyle = solid ? INK : '#eceef0'; c.fill(); c.lineWidth = 6; c.strokeStyle = INK; c.stroke(); };
  c.fillStyle = INK; c.fillRect(PAD + 11, y0 - 18, 6, split * 68); dot(y0 - 18, false); dot(y0 - 18 + split * 68, true);
  title.forEach((s, i) => text(s, PAD + 60, y0 + i * 68, 54, INK, 600));
  // Arrival
  const g = c.createLinearGradient(W, heroTop, W * 0.3, heroTop + heroH); g.addColorStop(0, '#2a3036'); g.addColorStop(0.6, INK); pill(36, heroTop, W - 72, heroH, 48, g);
  text(d.lead, PAD + 12, heroTop + 84, 36, PALE, 500);
  try { c.letterSpacing = '-10px'; c.fontStretch = 'expanded'; } catch { /* older browsers: normal width */ }
  const tw = text(d.time, PAD + 4, heroTop + 256, 192, '#fff', 300); try { c.letterSpacing = '0px'; c.fontStretch = 'normal'; } catch { /* same */ }
  text(d.ampm, PAD + tw + 24, heroTop + 256, 60, '#fff', 400);
  text(fit(d.leave, inner - 24, 36, 500), PAD + 12, heroTop + 322, 36, PALE, 500);
  const total = d.bar.reduce((n, b) => n + b.size, 0) || 1, room = inner - 24 - (d.bar.length - 1) * 8; let x = PAD + 12;
  for (const b of d.bar) { const w = Math.max(6, room * b.size / total); if (b.color) pill(x, heroTop + 358, w, 32, 8, b.color); else for (let k = x + 4; k < x + w - 2; k += 14) pill(k, heroTop + 371, 6, 6, 3, '#6d7781'); x += w + 8; }
  c.fillStyle = '#3b4249'; c.fillRect(PAD + 12, heroTop + 426, inner - 24, 2);
  const cell = (inner - 24) / d.facts.length;
  d.facts.forEach(([k, v], i) => { text(fit(k, cell - 16, 28, 500), PAD + 12 + i * cell, heroTop + 474, 28, PALE, 500); let size = 38; font(size, 600); while (size > 26 && c.measureText(v).width > cell - 16) font(size -= 2, 600); text(fit(v, cell - 10, size, 600), PAD + 12 + i * cell, heroTop + 520, size, '#fff', 600); });
  // Trains
  d.rides.forEach((r, i) => {
    const y = stepsTop + i * ROW, cx = PAD + 14;
    c.fillStyle = r.color; c.fillRect(cx - 6, y - 12, 12, ROW); c.beginPath(); c.arc(cx, y - 12, 15, 0, 7); c.fillStyle = '#eceef0'; c.fill(); c.lineWidth = 8; c.strokeStyle = r.color; c.stroke();
    text(fit(r.at, inner - 290, 38, 600), PAD + 60, y, 38, INK, 600); text(r.time, W - PAD, y, 36, INK, 500, 'right');
    font(28, 600); const name = fit(r.line, 420, 28, 600), w = c.measureText(name).width + 32;
    pill(PAD + 60, y + 24, w, 46, 10, r.color); text(name, PAD + 76, y + 57, 28, r.ink, 600); text(fit(r.info, inner - 90 - w, 30, 500), PAD + 78 + w, y + 57, 30, GREY, 500);
  });
  if (d.rides.length) { const y = stepsTop + d.rides.length * ROW; dot(y - 12, true); text(fit(d.end.at, inner - 290, 38, 600), PAD + 60, y, 38, INK, 600); text(d.end.time, W - PAD, y, 36, INK, 500, 'right'); }
  c.fillStyle = '#d5d9dd'; c.fillRect(PAD, H - 112, inner, 2);
  const fw = text(d.foot[1], W - PAD, H - 54, 27, INK, 600, 'right'); text(fit(d.foot[0], inner - fw - 30, 27, 500), PAD, H - 54, 27, GREY, 500);
  return new Promise((ok, no) => canvas.toBlob((b) => b ? ok(b) : no(new Error('No picture')), 'image/png'));
}
