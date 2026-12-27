(function () {
  'use strict';

  var dataEl = document.getElementById('odontogram-data');
  var card = document.getElementById('schema-3d-fdi');
  if (!dataEl || !card) return;
  var DATA = JSON.parse(dataEl.textContent || '{}');
  if (!DATA.patientId) return;

  var STATUSES = DATA.statuses || {};
  var NAMES = DATA.names || {};
  var records = {};
  (DATA.records || []).forEach(function (r) {
    records[String(r.tooth_number)] = { status: r.status || 'saine', note: r.note || '', updated_at: r.updated_at || '' };
  });

  var TEETH = [];
  [1, 2, 3, 4].forEach(function (q) { for (var p = 1; p <= 8; p++) TEETH.push(q * 10 + p); });

  function recordOf(n) { return records[String(n)] || { status: 'saine', note: '', updated_at: '' }; }
  function colorOf(status) { return (STATUSES[status] && STATUSES[status].color) || '#f4efe6'; }
  function labelOf(status) { return (STATUSES[status] && STATUSES[status].label) || status; }

  // ---------- Géométrie des arcades ----------
  var DIMS = {
    1: { w: 0.86, d: 0.70, h: 1.05 },
    2: { w: 0.66, d: 0.62, h: 0.92 },
    3: { w: 0.78, d: 0.80, h: 1.02 },
    4: { w: 0.72, d: 0.92, h: 0.84 },
    5: { w: 0.70, d: 0.92, h: 0.80 },
    6: { w: 1.05, d: 1.08, h: 0.74 },
    7: { w: 0.98, d: 1.02, h: 0.70 },
    8: { w: 0.90, d: 0.96, h: 0.66 }
  };

  function toothType(n) {
    var p = n % 10;
    if (p <= 2) return 'incisor';
    if (p === 3) return 'canine';
    if (p <= 5) return 'premolar';
    return 'molar';
  }

  // Place les 16 dents d'une arcade le long d'une courbe parabolique, espacées selon leur largeur.
  function buildArch(order, jaw) {
    var pts = [];
    var steps = 400;
    var A = jaw === 'upper' ? 3.55 : 3.35;
    var B = jaw === 'upper' ? 4.35 : 4.05;
    var prev = null;
    var cum = [0];
    for (var i = 0; i <= steps; i++) {
      var u = -1.12 + (2.24 * i) / steps;
      var p = { x: A * u, z: B * (1 - u * u) };
      if (prev) cum.push(cum[cum.length - 1] + Math.hypot(p.x - prev.x, p.z - prev.z));
      pts.push(p);
      prev = p;
    }
    var widths = order.map(function (n) { return DIMS[n % 10].w + 0.08; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0);
    var arcLen = cum[cum.length - 1];
    var scale = arcLen / total;
    var out = [];
    var acc = 0;
    order.forEach(function (n, idx) {
      var center = (acc + widths[idx] / 2) * scale;
      acc += widths[idx];
      var j = 0;
      while (j < cum.length - 1 && cum[j + 1] < center) j++;
      var p0 = pts[j];
      var p1 = pts[Math.min(j + 1, pts.length - 1)];
      var tx = p1.x - p0.x;
      var tz = p1.z - p0.z;
      var tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      // normale sortante (vestibulaire)
      var nx = tz;
      var nz = -tx;
      if (nx * p0.x + nz * (p0.z - B * 0.45) < 0) { nx = -nx; nz = -nz; }
      out.push({ n: n, x: p0.x, z: p0.z, tx: tx, tz: tz, nx: nx, nz: nz, jaw: jaw });
    });
    return { teeth: out, pts: pts, A: A, B: B };
  }

  var UPPER = buildArch([18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], 'upper');
  var LOWER = buildArch([48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38], 'lower');
  var PLACEMENTS = {};
  UPPER.teeth.concat(LOWER.teeth).forEach(function (t) { PLACEMENTS[t.n] = t; });

  // ---------- Maillages ----------
  function ring(w, d, y, power) {
    var seg = 14;
    var pts = [];
    for (var i = 0; i < seg; i++) {
      var a = (i / seg) * Math.PI * 2;
      var c = Math.cos(a);
      var s = Math.sin(a);
      var x = Math.sign(c) * Math.pow(Math.abs(c), power) * (w / 2);
      var z = Math.sign(s) * Math.pow(Math.abs(s), power) * (d / 2);
      pts.push([x, y, z]);
    }
    return pts;
  }

  function buildToothMesh(n) {
    var type = toothType(n);
    var dim = DIMS[n % 10];
    var h = dim.h;
    var ringsDef;
    if (type === 'incisor') {
      ringsDef = [[0.78, 0.86, 0], [1.0, 1.0, 0.45], [1.0, 0.62, 0.92], [0.96, 0.42, 1.0]];
    } else if (type === 'canine') {
      ringsDef = [[0.8, 0.86, 0], [1.0, 1.0, 0.42], [0.86, 0.8, 0.82], [0.3, 0.3, 1.0]];
    } else if (type === 'premolar') {
      ringsDef = [[0.8, 0.84, 0], [1.0, 1.0, 0.45], [0.96, 0.96, 0.9], [0.84, 0.86, 1.0]];
    } else {
      ringsDef = [[0.84, 0.86, 0], [1.0, 1.0, 0.42], [1.0, 1.0, 0.88], [0.92, 0.92, 1.0]];
    }
    var power = type === 'molar' ? 0.62 : type === 'premolar' ? 0.72 : 0.8;
    var rings = ringsDef.map(function (r) { return ring(dim.w * r[0], dim.d * r[1], r[2] * h, power); });
    var seg = rings[0].length;
    var faces = [];
    for (var k = 0; k < rings.length - 1; k++) {
      for (var i = 0; i < seg; i++) {
        var j = (i + 1) % seg;
        faces.push([rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]]);
      }
    }
    // Face occlusale / bord libre avec cuspides
    var top = rings[rings.length - 1];
    var cusps = [];
    if (type === 'molar') {
      var cw = dim.w * 0.24, cd = dim.d * 0.24;
      cusps = [[-cw, h * 1.1, -cd], [cw, h * 1.1, -cd], [cw, h * 1.08, cd], [-cw, h * 1.08, cd]];
    } else if (type === 'premolar') {
      cusps = [[0, h * 1.12, -dim.d * 0.22], [0, h * 1.07, dim.d * 0.22]];
    }
    if (cusps.length) {
      for (var c = 0; c < cusps.length; c++) {
        var next = cusps[(c + 1) % cusps.length];
        // éventail depuis chaque cuspide vers la portion d'anneau correspondante
        var start = Math.floor((c * seg) / cusps.length);
        var end = Math.floor(((c + 1) * seg) / cusps.length);
        for (var s = start; s < end; s++) {
          faces.push([cusps[c], top[s % seg], top[(s + 1) % seg]]);
        }
        faces.push([cusps[c], top[end % seg], next]);
      }
      if (cusps.length === 4) faces.push([cusps[0], cusps[1], cusps[2], cusps[3]]);
    } else {
      faces.push(top.slice());
    }
    faces.push(rings[0].slice().reverse());
    return { faces: faces, h: h };
  }

  var MESHES = {};
  TEETH.forEach(function (n) { MESHES[n] = buildToothMesh(n); });

  function buildGumMesh(arch, jaw) {
    var faces = [];
    var pts = arch.pts;
    var sign = jaw === 'upper' ? 1 : -1;
    var profile = [
      [0.00, 0.00], [0.40, 0.08], [0.50, 0.40], [0.46, 0.85], [0.28, 1.20], [0.00, 1.35],
      [-0.28, 1.20], [-0.46, 0.85], [-0.50, 0.40], [-0.40, 0.08]
    ];
    var base = jaw === 'upper' ? 0.78 : -0.78;
    for (var i = 0; i < pts.length - 1; i += 4) {
      var i2 = Math.min(i + 4, pts.length - 1);
      var a = pts[i], b = pts[i2];
      var na = outward(arch, a), nb = outward(arch, b);
      for (var k = 0; k < profile.length; k++) {
        var k2 = (k + 1) % profile.length;
        var pA1 = gumPoint(a, na, profile[k], base, sign);
        var pB1 = gumPoint(b, nb, profile[k], base, sign);
        var pB2 = gumPoint(b, nb, profile[k2], base, sign);
        var pA2 = gumPoint(a, na, profile[k2], base, sign);
        faces.push([pA1, pB1, pB2, pA2]);
      }
    }
    return faces;
  }

  function outward(arch, p) {
    var nx = p.x;
    var nz = p.z - arch.B * 0.45;
    var l = Math.hypot(nx, nz) || 1;
    return { x: nx / l, z: nz / l };
  }

  function gumPoint(p, nrm, prof, base, sign) {
    return [p.x + nrm.x * prof[0], base + sign * prof[1], p.z + nrm.z * prof[0]];
  }

  var GUM_UPPER = buildGumMesh(UPPER, 'upper');
  var GUM_LOWER = buildGumMesh(LOWER, 'lower');

  // ---------- Rendu ----------
  var canvas = card.querySelector('.odontogram-canvas');
  var ctx = canvas.getContext('2d');
  var view = { yaw: 0, pitch: 0.18, zoom: 1, hide: null };
  var selected = null;
  var mode = '3d';
  var hitAreas = [];

  var PRESETS = {
    face: { yaw: 0, pitch: 0.18, zoom: 1 },
    sup: { yaw: 0, pitch: -1.3, zoom: 1.0, hide: 'lower' },
    inf: { yaw: 0, pitch: 1.3, zoom: 1.0, hide: 'upper' },
    droite: { yaw: -1.15, pitch: 0.12, zoom: 1 },
    gauche: { yaw: 1.15, pitch: 0.12, zoom: 1 },
    reset: { yaw: 0, pitch: 0.18, zoom: 1 }
  };

  function hexToRgb(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var v = parseInt(h, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  function shade(hex, factor, spec) {
    var rgb = hexToRgb(hex);
    var out = rgb.map(function (c) {
      var v = c * factor;
      if (spec) v = v + (255 - v) * spec;
      return Math.max(0, Math.min(255, Math.round(v)));
    });
    return 'rgb(' + out.join(',') + ')';
  }

  var LIGHT = (function () {
    var l = [-0.35, 0.75, 0.56];
    var n = Math.hypot(l[0], l[1], l[2]);
    return [l[0] / n, l[1] / n, l[2] / n];
  })();

  function rotate(p) {
    var cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    var x1 = p[0] * cy + p[2] * sy;
    var z1 = -p[0] * sy + p[2] * cy;
    var cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    var y2 = p[1] * cp - z1 * sp;
    var z2 = p[1] * sp + z1 * cp;
    return [x1, y2, z2];
  }

  function resize() {
    var rect = canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var w = Math.max(280, Math.round(rect.width));
    var h = Math.max(260, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: w, h: h };
  }

  function toothWorldFaces(n) {
    var t = PLACEMENTS[n];
    var mesh = MESHES[n];
    var upper = t.jaw === 'upper';
    var gap = 0.12;
    return mesh.faces.map(function (face) {
      return face.map(function (v) {
        var lx = v[0], ly = v[1], lz = v[2];
        var y = upper ? gap + ly : -gap - ly;
        return [
          t.x + t.tx * lx + t.nx * lz,
          y,
          t.z + t.tz * lx + t.nz * lz
        ];
      });
    });
  }

  function normal(face) {
    var a = face[0], b = face[1], c = face[2];
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    var l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  function draw() {
    if (mode !== '3d') return;
    var size = resize();
    var W = size.w, H = size.h;
    ctx.clearRect(0, 0, W, H);
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#1d2b36');
    bg.addColorStop(1, '#0f1a22');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    var baseScale = Math.min(W / 11.5, H / 8.2) * view.zoom;
    var focal = 26;
    var cx = W / 2, cy = H / 2 + H * 0.02;

    function project(p) {
      var r = rotate(p);
      var persp = focal / (focal - r[2]);
      return { x: cx + r[0] * baseScale * persp, y: cy - r[1] * baseScale * persp, z: r[2], s: persp };
    }

    var drawList = [];

    function pushFaces(faces, color, opts) {
      opts = opts || {};
      faces.forEach(function (face) {
        var cam = face.map(rotate);
        var depth = cam.reduce(function (a, p) { return a + p[2]; }, 0) / cam.length;
        drawList.push({ face: face, cam: cam, depth: depth, color: color, opts: opts });
      });
    }

    if (view.hide !== 'upper') pushFaces(GUM_UPPER, '#d9787f', { gum: true });
    if (view.hide !== 'lower') pushFaces(GUM_LOWER, '#d9787f', { gum: true });

    TEETH.forEach(function (n) {
      if (view.hide && PLACEMENTS[n].jaw === view.hide) return;
      var rec = recordOf(n);
      var faces = toothWorldFaces(n);
      if (rec.status === 'absente') {
        pushFaces(faces, '#9fb0bd', { absent: true, tooth: n });
      } else {
        pushFaces(faces, colorOf(rec.status), { tooth: n, implant: rec.status === 'implant' });
      }
    });

    // Algorithme du peintre : du plus loin au plus proche
    drawList.sort(function (a, b) { return a.depth - b.depth; });

    drawList.forEach(function (item) {
      var pts = item.face.map(project);
      ctx.beginPath();
      pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
      ctx.closePath();
      if (item.opts.absent) {
        ctx.save();
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = '#c9ced6';
        ctx.fill();
        ctx.globalAlpha = 0.85;
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = '#d6dde3';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        return;
      }
      var nrm = normal(item.cam);
      // éclairage double face
      var diff = Math.abs(nrm[0] * LIGHT[0] + nrm[1] * LIGHT[1] + nrm[2] * LIGHT[2]);
      var factor = 0.55 + 0.5 * diff;
      var spec = Math.pow(diff, 18) * (item.opts.gum ? 0.18 : 0.42);
      ctx.fillStyle = shade(item.color, factor, spec);
      ctx.fill();
      ctx.strokeStyle = item.opts.gum ? 'rgba(150,70,78,0.25)' : 'rgba(60,50,40,0.18)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    });

    // Badges FDI : toujours lisibles, placés côté vestibulaire
    hitAreas = [];
    var badges = TEETH.filter(function (n) { return !(view.hide && PLACEMENTS[n].jaw === view.hide); }).map(function (n) {
      var t = PLACEMENTS[n];
      var upper = t.jaw === 'upper';
      var center = [t.x, upper ? 0.62 : -0.62, t.z];
      var pc = project(center);
      var back = (n % 10) >= 6 ? 0.35 : 0;
      var badgePos = [t.x + t.nx * (0.55 + back) + t.tx * 0, upper ? 1.75 + back * 0.6 : -1.75 - back * 0.6, t.z + t.nz * (0.55 + back)];
      var pb = project(badgePos);
      var radius = Math.max(11, Math.min(17, baseScale * 0.2 * pc.s));
      var hitR = Math.max(16, baseScale * 0.48 * pc.s);
      return { n: n, pc: pc, pb: pb, r: radius, hitR: hitR };
    });

    for (var iter = 0; iter < 40; iter++) {
      for (var i = 0; i < badges.length; i++) {
        for (var j = i + 1; j < badges.length; j++) {
          var a = badges[i], b2 = badges[j];
          var dx = b2.pb.x - a.pb.x, dy = b2.pb.y - a.pb.y;
          var dist = Math.hypot(dx, dy) || 0.01;
          var minD = a.r + b2.r + 2;
          if (dist < minD) {
            var push = (minD - dist) / 2;
            var ux = dx / dist, uy = dy / dist;
            a.pb = { x: a.pb.x - ux * push, y: a.pb.y - uy * push };
            b2.pb = { x: b2.pb.x + ux * push, y: b2.pb.y + uy * push };
          }
        }
      }
    }
    badges.forEach(function (b) {
      b.pb.x = Math.max(b.r + 2, Math.min(W - b.r - 2, b.pb.x));
      b.pb.y = Math.max(b.r + 2, Math.min(H - b.r - 2, b.pb.y));
    });

    badges.forEach(function (b) {
      var rec = recordOf(b.n);
      var isSel = selected === b.n;
      ctx.beginPath();
      ctx.moveTo(b.pc.x, b.pc.y);
      ctx.lineTo(b.pb.x, b.pb.y);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (isSel) {
        ctx.beginPath();
        ctx.arc(b.pc.x, b.pc.y, b.hitR * 0.8, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(b.pb.x, b.pb.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = isSel ? '#ffd166' : (rec.status === 'saine' ? '#ffffff' : colorOf(rec.status));
      ctx.fill();
      ctx.lineWidth = isSel ? 2.5 : 1.2;
      ctx.strokeStyle = isSel ? '#b7791f' : 'rgba(0,0,0,0.45)';
      ctx.stroke();
      var rgb = hexToRgb(isSel ? '#ffd166' : (rec.status === 'saine' ? '#ffffff' : colorOf(rec.status)));
      var lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      ctx.fillStyle = lum > 0.6 ? '#14202a' : '#ffffff';
      ctx.font = 'bold ' + Math.round(b.r * 1.05) + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(b.n), b.pb.x, b.pb.y + 0.5);
      hitAreas.push(b);
    });

    // Repères d'orientation
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Droite patient', 10, H - 10);
    ctx.textAlign = 'right';
    ctx.fillText('Gauche patient', W - 10, H - 10);
  }

  // ---------- Vue 2D ----------
  var toothButtons = Array.prototype.slice.call(card.querySelectorAll('.fdi-tooth'));

  function refresh2d() {
    toothButtons.forEach(function (btn) {
      var n = btn.getAttribute('data-tooth');
      var rec = recordOf(n);
      btn.setAttribute('data-status', rec.status);
      btn.style.setProperty('--tooth-color', colorOf(rec.status));
      btn.classList.toggle('selected', selected === Number(n));
      var note = btn.querySelector('.fdi-tooth-note');
      if (note) note.textContent = rec.note ? rec.note : (rec.status !== 'saine' ? labelOf(rec.status) : '');
    });
    var body = card.querySelector('[data-od-notes-body]');
    if (body) {
      body.innerHTML = '';
      var annotated = TEETH.filter(function (n) { var r = recordOf(n); return r.status !== 'saine' || r.note; });
      if (!annotated.length) {
        var tr = document.createElement('tr');
        var td = document.createElement('td');
        td.colSpan = 4;
        td.textContent = 'Aucune dent annotée.';
        tr.appendChild(td);
        body.appendChild(tr);
      }
      annotated.forEach(function (n) {
        var r = recordOf(n);
        var tr = document.createElement('tr');
        [String(n), NAMES[n] || '', labelOf(r.status), r.note || ''].forEach(function (txt, i) {
          var td = document.createElement('td');
          if (i === 2) {
            var sw = document.createElement('span');
            sw.className = 'legend-swatch';
            sw.style.background = colorOf(r.status);
            td.appendChild(sw);
            td.appendChild(document.createTextNode(' ' + txt));
          } else {
            td.textContent = txt;
          }
          tr.appendChild(td);
        });
        body.appendChild(tr);
      });
    }
  }

  // ---------- Panneau clinique ----------
  var form = card.querySelector('[data-od-form]');
  var panelTitle = card.querySelector('[data-od-panel-title]');
  var panelHint = card.querySelector('[data-od-panel-hint]');
  var feedback = card.querySelector('[data-od-feedback]');
  var historyBox = card.querySelector('[data-od-history]');
  var historyList = card.querySelector('[data-od-history-list]');
  var updatedEl = card.querySelector('[data-od-updated]');

  function formatStamp(value) {
    if (!value) return '';
    var d = new Date(String(value).includes('T') ? value : String(value).replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleString('fr-FR', { timeZone: 'Africa/Djibouti', dateStyle: 'short', timeStyle: 'short' });
  }

  function selectTooth(n, scroll) {
    selected = Number(n);
    var rec = recordOf(n);
    panelTitle.textContent = 'Dent ' + n + ' — ' + (NAMES[n] || '');
    panelHint.hidden = true;
    form.hidden = false;
    form.setAttribute('action', '/odontogramme/' + DATA.patientId + '/dents/' + n);
    form.querySelector('[name="tooth_number"]').value = n;
    var radio = form.querySelector('input[name="status"][value="' + rec.status + '"]');
    if (radio) radio.checked = true;
    form.querySelector('[name="note"]').value = rec.note || '';
    updatedEl.textContent = rec.updated_at ? 'Mis à jour : ' + formatStamp(rec.updated_at) : '';
    feedback.hidden = true;

    var hist = (DATA.history && DATA.history[String(n)]) || [];
    historyList.innerHTML = '';
    historyBox.hidden = false;
    if (!hist.length) {
      var li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'Aucun diagnostic ni acte enregistré sur cette dent.';
      historyList.appendChild(li);
    }
    hist.forEach(function (h) {
      var li = document.createElement('li');
      var strong = document.createElement('strong');
      strong.textContent = h.kind + (h.date ? ' · ' + String(h.date).slice(0, 10).split('-').reverse().join('/') : '');
      li.appendChild(strong);
      li.appendChild(document.createTextNode(' — ' + (h.label || '')));
      if (h.detail) {
        var small = document.createElement('div');
        small.className = 'muted small';
        small.textContent = h.detail;
        li.appendChild(small);
      }
      if (h.href) {
        var a = document.createElement('a');
        a.href = h.href;
        a.textContent = ' Ouvrir';
        li.appendChild(a);
      }
      historyList.appendChild(li);
    });
    refresh2d();
    draw();
    if (scroll && window.matchMedia('(max-width: 980px)').matches) {
      card.querySelector('.odontogram-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function showFeedback(message, ok) {
    feedback.hidden = false;
    feedback.textContent = message;
    feedback.className = 'odontogram-feedback ' + (ok ? 'ok' : 'ko');
  }

  if (form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!selected) return;
      var n = selected;
      var statusInput = form.querySelector('input[name="status"]:checked');
      var payload = {
        _csrf: form.querySelector('[name="_csrf"]').value,
        status: statusInput ? statusInput.value : 'saine',
        note: form.querySelector('[name="note"]').value
      };
      var btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      fetch('/odontogramme/' + DATA.patientId + '/dents/' + n, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': payload._csrf },
        body: JSON.stringify(payload)
      })
        .then(function (res) { return res.json().then(function (j) { return { ok: res.ok, body: j }; }); })
        .then(function (r) {
          if (!r.ok || !r.body.ok) throw new Error((r.body && r.body.error) || 'Enregistrement impossible.');
          records[String(n)] = { status: r.body.record.status, note: r.body.record.note || '', updated_at: r.body.record.updated_at };
          updatedEl.textContent = 'Mis à jour : ' + formatStamp(r.body.record.updated_at);
          showFeedback(r.body.message || ('Dent ' + n + ' enregistrée.'), true);
          refresh2d();
          draw(); // rotation et zoom conservés
        })
        .catch(function (err) { showFeedback(err.message || 'Enregistrement impossible.', false); })
        .then(function () { btn.disabled = false; });
    });
  }

  // ---------- Interactions canvas ----------
  var pointers = {};
  var drag = null;
  var pinchStart = null;

  function pointerList() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }

  canvas.addEventListener('pointerdown', function (ev) {
    canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    var list = pointerList();
    if (list.length === 1) {
      drag = { x: ev.clientX, y: ev.clientY, yaw: view.yaw, pitch: view.pitch, moved: false };
    } else if (list.length === 2) {
      pinchStart = { dist: Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y), zoom: view.zoom };
      drag = null;
    }
  });

  canvas.addEventListener('pointermove', function (ev) {
    if (!pointers[ev.pointerId]) return;
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    var list = pointerList();
    if (list.length === 2 && pinchStart) {
      var dist = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
      view.zoom = Math.max(0.5, Math.min(2.6, pinchStart.zoom * (dist / (pinchStart.dist || 1))));
      draw();
      return;
    }
    if (!drag) return;
    var dx = ev.clientX - drag.x;
    var dy = ev.clientY - drag.y;
    if (Math.hypot(dx, dy) > 6) drag.moved = true;
    if (drag.moved) {
      view.yaw = drag.yaw + dx * 0.01;
      view.pitch = Math.max(-1.45, Math.min(1.45, drag.pitch + dy * 0.008));
      draw();
    }
  });

  function endPointer(ev) {
    var wasDrag = drag;
    delete pointers[ev.pointerId];
    if (pointerList().length < 2) pinchStart = null;
    if (wasDrag && !wasDrag.moved && ev.type === 'pointerup') {
      var rect = canvas.getBoundingClientRect();
      pick(ev.clientX - rect.left, ev.clientY - rect.top);
    }
    drag = null;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', function (ev) { delete pointers[ev.pointerId]; drag = null; pinchStart = null; });

  function pick(x, y) {
    var best = null;
    var bestD = Infinity;
    hitAreas.forEach(function (b) {
      var dBadge = Math.hypot(b.pb.x - x, b.pb.y - y);
      var dTooth = Math.hypot(b.pc.x - x, b.pc.y - y);
      var d = Math.min(dBadge <= b.r + 4 ? dBadge : Infinity, dTooth <= b.hitR ? dTooth + b.r : Infinity);
      if (d < bestD) { bestD = d; best = b; }
    });
    if (best) selectTooth(best.n, true);
  }

  canvas.addEventListener('wheel', function (ev) {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    view.zoom = Math.max(0.5, Math.min(2.6, view.zoom * (ev.deltaY < 0 ? 1.08 : 0.92)));
    draw();
  }, { passive: false });

  toothButtons.forEach(function (btn) {
    btn.addEventListener('click', function () { selectTooth(Number(btn.getAttribute('data-tooth')), true); });
  });

  // ---------- Barre d'outils ----------
  var view3d = card.querySelector('[data-od-view="3d"]');
  var view2d = card.querySelector('[data-od-view="2d"]');
  var modeButtons = Array.prototype.slice.call(card.querySelectorAll('[data-od-mode]'));

  function setMode(next) {
    mode = next;
    view3d.hidden = next !== '3d';
    view2d.hidden = next !== '2d';
    Array.prototype.forEach.call(card.querySelectorAll('[data-od-3d-only]'), function (el) { el.hidden = next !== '3d'; });
    modeButtons.forEach(function (b) {
      var active = b.getAttribute('data-od-mode') === next;
      b.classList.toggle('btn-primary', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    refresh2d();
    if (next === '3d') draw();
  }

  modeButtons.forEach(function (b) {
    b.addEventListener('click', function () { setMode(b.getAttribute('data-od-mode')); });
  });

  Array.prototype.forEach.call(card.querySelectorAll('[data-od-preset]'), function (b) {
    b.addEventListener('click', function () {
      var p = PRESETS[b.getAttribute('data-od-preset')];
      if (!p) return;
      view.yaw = p.yaw; view.pitch = p.pitch; view.zoom = p.zoom; view.hide = p.hide || null;
      draw();
    });
  });

  Array.prototype.forEach.call(card.querySelectorAll('[data-od-zoom]'), function (b) {
    b.addEventListener('click', function () {
      view.zoom = Math.max(0.5, Math.min(2.6, view.zoom * (b.getAttribute('data-od-zoom') === 'in' ? 1.15 : 0.87)));
      draw();
    });
  });

  var printBtn = card.querySelector('[data-od-print]');
  var previousMode = '3d';
  if (printBtn) {
    printBtn.addEventListener('click', function () {
      previousMode = mode;
      setMode('2d');
      document.body.classList.add('printing-odontogram');
      setTimeout(function () { window.print(); }, 60);
    });
  }
  window.addEventListener('afterprint', function () {
    document.body.classList.remove('printing-odontogram');
    setMode(previousMode);
  });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(draw, 80);
  });
  window.addEventListener('orientationchange', function () { setTimeout(draw, 200); });

  refresh2d();
  draw();
})();
