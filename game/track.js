// track.js — the circuit: a closed loop built from a Catmull-Rom spline through
// hand-placed control points, plus the lap / checkpoint logic that rides on it.
// One job: know where the road is, and how far along it anything is.

(function () {
  'use strict';

  // Control points of the loop, in world pixels (world is 1700 x 1050).
  // Shape: long bottom straight, a tight hairpin on the right, an S through
  // the middle, and a fast left-hand sweeper. Every corner is different, so
  // braking points matter and no two laps feel the same.
  var CONTROL = [
    [250, 800],
    [850, 860],
    [1400, 820],
    [1560, 650],
    [1480, 450],
    [1250, 380],
    [1050, 520],
    [850, 380],
    [600, 500],
    [420, 380],
    [230, 520],
  ];

  var SAMPLES_PER_SEGMENT = 26;
  var HALF_WIDTH = 56;
  var SECTORS = 8;

  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    ];
  }

  function buildTrack() {
    var n = CONTROL.length;
    var pts = [];
    var i, j;
    for (i = 0; i < n; i++) {
      var p0 = CONTROL[(i - 1 + n) % n];
      var p1 = CONTROL[i];
      var p2 = CONTROL[(i + 1) % n];
      var p3 = CONTROL[(i + 2) % n];
      for (j = 0; j < SAMPLES_PER_SEGMENT; j++) {
        pts.push(catmullRom(p0, p1, p2, p3, j / SAMPLES_PER_SEGMENT));
      }
    }
    var total = pts.length;
    // Arc-length table so distance along the loop is measured in pixels.
    var cum = new Array(total + 1);
    cum[0] = 0;
    for (i = 0; i < total; i++) {
      var a = pts[i];
      var b = pts[(i + 1) % total];
      cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    var length = cum[total];
    // Curvature per sample, for cornering speed and curb painting.
    var curv = new Array(total);
    for (i = 0; i < total; i++) {
      var prev = pts[(i - 2 + total) % total];
      var next = pts[(i + 2) % total];
      var here = pts[i];
      var d1 = Math.atan2(here[1] - prev[1], here[0] - prev[0]);
      var d2 = Math.atan2(next[1] - here[1], next[0] - here[0]);
      var turn = d2 - d1;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      curv[i] = Math.abs(turn);
    }
    // Tightest corner: paint kerbs around it.
    var hairpin = 0;
    for (i = 0; i < total; i++) if (curv[i] > curv[hairpin]) hairpin = i;

    return {
      pts: pts,
      cum: cum,
      total: total,
      length: length,
      curv: curv,
      hairpin: hairpin,
      halfWidth: HALF_WIDTH,
      sectors: SECTORS,
      worldW: 1700,
      worldH: 1050,
    };
  }

  // Nearest centreline sample to (x, y). Returns { index, dist, px, py }.
  function nearestOnTrack(track, x, y) {
    var best = -1;
    var bestD2 = Infinity;
    for (var i = 0; i < track.total; i++) {
      var p = track.pts[i];
      var dx = p[0] - x;
      var dy = p[1] - y;
      var d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    var bp = track.pts[best];
    return { index: best, dist: Math.sqrt(bestD2), px: bp[0], py: bp[1] };
  }

  // Point and heading at arc distance s (wraps around the loop).
  function pointAt(track, s) {
    var len = track.length;
    s = ((s % len) + len) % len;
    var lo = 0;
    var hi = track.total;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (track.cum[mid + 1] < s) lo = mid + 1; else hi = mid;
    }
    var i = lo;
    var a = track.pts[i];
    var b = track.pts[(i + 1) % track.total];
    var segLen = track.cum[i + 1] - track.cum[i] || 1;
    var f = (s - track.cum[i]) / segLen;
    return {
      x: a[0] + (b[0] - a[0]) * f,
      y: a[1] + (b[1] - a[1]) * f,
      angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
    };
  }

  // Curvature a little way ahead of arc distance s (0 = straight, higher = tighter).
  function curvatureAhead(track, s, ahead) {
    var p1 = pointAt(track, s + ahead * 0.4);
    var p2 = pointAt(track, s + ahead);
    var a = p2.angle - p1.angle;
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return Math.abs(a) / Math.max(1, ahead * 0.6);
  }

  // Draw the whole circuit: grass is the page background; here the asphalt,
  // edge lines, centre dashes, kerbs on the hairpin and the chequered line.
  function drawTrack(ctx, track, cam) {
    var pts = track.pts;
    var i;
    ctx.save();
    ctx.translate(-cam.x, -cam.y);

    // Asphalt: white edge first, then the road surface, then centre dashes.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = track.halfWidth * 2 + 10;
    ctx.stroke();
    ctx.strokeStyle = '#3d4148';
    ctx.lineWidth = track.halfWidth * 2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    ctx.setLineDash([26, 30]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Red/white kerbs hugging the hairpin, on both edges.
    for (i = -26; i <= 26; i++) {
      var idx = (track.hairpin + i + track.total) % track.total;
      if (i % 2 === 0) continue;
      var p = pts[idx];
      var q = pts[(idx + 1) % track.total];
      var ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
      var nx = Math.cos(ang + Math.PI / 2);
      var ny = Math.sin(ang + Math.PI / 2);
      ctx.fillStyle = (Math.abs(i) % 4 < 2) ? '#d33' : '#f5f5f5';
      ctx.fillRect(p[0] + nx * (track.halfWidth + 2) - 4, p[1] + ny * (track.halfWidth + 2) - 4, 8, 8);
      ctx.fillRect(p[0] - nx * (track.halfWidth + 2) - 4, p[1] - ny * (track.halfWidth + 2) - 4, 8, 8);
    }

    // Chequered start/finish line across the road at sample 0.
    var s0 = pts[0];
    var s1 = pts[1];
    var sa = Math.atan2(s1[1] - s0[1], s1[0] - s0[0]);
    var sx = Math.cos(sa + Math.PI / 2);
    var sy = Math.sin(sa + Math.PI / 2);
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#111' : '#fff';
        var ox = sx * (-track.halfWidth + c * (track.halfWidth * 2 / 8));
        var oy = sy * (-track.halfWidth + c * (track.halfWidth * 2 / 8));
        ctx.fillRect(s0[0] + ox + Math.cos(sa) * (r * 9 - 9), s0[1] + oy + Math.sin(sa) * (r * 9 - 9), 16, 9);
      }
    }
    ctx.restore();
  }

  // Mini-map: the loop shrunk into a small box, with dots for the cars.
  function drawMinimap(ctx, track, cars, w, h) {
    var pad = 8;
    var sx = (w - pad * 2) / track.worldW;
    var sy = (h - pad * 2) / track.worldH;
    var s = Math.min(sx, sy);
    var ox = pad + (w - pad * 2 - track.worldW * s) / 2;
    var oy = pad + (h - pad * 2 - track.worldH * s) / 2;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    for (var i = 0; i < track.pts.length; i++) {
      var p = track.pts[i];
      if (i === 0) ctx.moveTo(ox + p[0] * s, oy + p[1] * s);
      else ctx.lineTo(ox + p[0] * s, oy + p[1] * s);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();
    for (var c = 0; c < cars.length; c++) {
      var car = cars[c];
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.arc(ox + car.x * s, oy + car.y * s, car.isPlayer ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  window.TurboTrack = {
    buildTrack: buildTrack,
    nearestOnTrack: nearestOnTrack,
    pointAt: pointAt,
    curvatureAhead: curvatureAhead,
    drawTrack: drawTrack,
    drawMinimap: drawMinimap,
  };
})();
