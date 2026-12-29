'use strict';

const { escapeHtml: esc } = require('../utils/helpers');
const num = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(n || 0));
const pct = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Number(n || 0)) + ' %';

function niceMax(max, integer) {
  if (max <= 0) return integer ? 4 : 1000;
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map((x) => x * power).find((x) => x >= rough) || 10 * power;
  if (integer) step = Math.max(1, Math.ceil(step));
  return Math.ceil(max / step) * step;
}

function compact(n) {
  if (n >= 1000000) return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(n / 1000000) + ' M';
  if (n >= 1000) return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(n / 1000) + ' k';
  return num(n);
}

function line(points, metric, title, mobile) {
  const w = mobile ? 350 : 720;
  const h = mobile ? 220 : 250;
  const left = mobile ? 43 : 62, right = 15, top = 15, bottom = 38;
  const iw = w - left - right, ih = h - top - bottom;
  const integer = metric === 'count';
  const max = niceMax(Math.max(0, ...points.map((p) => p[metric])), integer);
  const x = (i) => points.length === 1 ? left + iw / 2 : left + (i * iw) / (points.length - 1);
  const y = (v) => top + ih - (v / max) * ih;
  const color = integer ? '#0e7490' : '#6d28d9';
  let svg = '<svg class="' + (mobile ? 'rs-mobile' : 'rs-desktop') + '" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(title) + '"><title>' + esc(title) + '</title>';
  for (let i = 0; i <= 4; i += 1) {
    if (integer && max < 4 && i > max) continue;
    const v = integer && max < 4 ? i : max * i / 4;
    svg += '<line x1="' + left + '" x2="' + (w - right) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="#e2e8f0"/>';
    svg += '<text x="' + (left - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end" font-size="12" fill="#475569">' + esc(compact(v)) + '</text>';
  }
  const coords = points.map((p, i) => x(i).toFixed(1) + ',' + y(p[metric]).toFixed(1)).join(' ');
  svg += '<polyline points="' + coords + '" fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
  points.forEach((p, i) => {
    const label = p.label + ' : ' + num(p[metric]) + (integer ? ' reçu(s)' : ' DJF');
    svg += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p[metric]).toFixed(1) + '" r="' + (points.length > 35 ? 2.5 : 3.8) + '" fill="' + color + '"><title>' + esc(label) + '</title></circle>';
  });
  const maxLabels = mobile ? 5 : 12;
  const labels = new Set();
  const count = Math.min(points.length, maxLabels);
  for (let i = 0; i < count; i += 1) labels.add(count === 1 ? 0 : Math.round(i * (points.length - 1) / (count - 1)));
  for (const i of labels) {
    const anchor = points.length > 1 && i === 0 ? 'start' : points.length > 1 && i === points.length - 1 ? 'end' : 'middle';
    svg += '<text x="' + x(i).toFixed(1) + '" y="' + (h - 12) + '" text-anchor="' + anchor + '" font-size="12" fill="#475569">' + esc(points[i].short) + '</text>';
  }
  return svg + '</svg>';
}

function lineChart(points, metric, title) {
  if (!points.length) return '<p class="muted">Aucune donnée datée pour cette période.</p>';
  return line(points, metric, title, false) + line(points, metric, title, true);
}

function donut(list, title) {
  const total = list.reduce((s, r) => s + r.total, 0);
  let svg = '<svg class="rs-donut" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" role="img" aria-label="' + esc(title) + '"><title>' + esc(title) + '</title>';
  svg += '<circle cx="100" cy="100" r="72" fill="none" stroke="#e5e7eb" stroke-width="38"/>';
  let offset = 0;
  const circumference = 2 * Math.PI * 72;
  for (const r of list) {
    if (!total || r.total <= 0) continue;
    const length = circumference * r.total / total;
    svg += '<circle cx="100" cy="100" r="72" fill="none" stroke="' + esc(r.color) + '" stroke-width="38" stroke-dasharray="' + length.toFixed(3) + ' ' + circumference.toFixed(3) + '" stroke-dashoffset="' + (-offset).toFixed(3) + '" transform="rotate(-90 100 100)"><title>' + esc(r.label + ' : ' + num(r.total) + ' DJF (' + pct(r.percent) + ')') + '</title></circle>';
    offset += length;
  }
  svg += '<text x="100" y="98" text-anchor="middle" font-size="19" font-weight="700" fill="#1f2937">' + esc(compact(total)) + '</text><text x="100" y="119" text-anchor="middle" font-size="13" fill="#475569">DJF</text></svg>';
  let html = '<div class="rs-pie">' + svg + '<ul class="rs-legend">';
  for (const r of list) {
    html += '<li><span class="rs-swatch" style="background:' + esc(r.color) + '"></span><div><strong>' + esc(r.label) + ' — ' + esc(pct(r.percent)) + '</strong><span>' + esc(num(r.total)) + ' DJF · ' + r.count + (r.count > 1 ? ' reçus' : ' reçu') + '</span></div></li>';
  }
  if (!list.length) html += '<li>Aucun reçu pour cette période.</li>';
  return html + '</ul></div>';
}

module.exports = { lineChart, donut };
