// race.js — the race itself: countdown, laps, positions, the HUD, the camera,
// keyboard and mouse input, the demo autopilot, and the finish standings.
// One job: run a race from the title screen to the results table.

(function () {
  'use strict';

  var TOTAL_LAPS = 3;
  var VIEW_W = 960;
  var VIEW_H = 600;

  var params = new URLSearchParams(window.location.search);
  var DEMO = params.get('demo') === '1';
  var LAPS = Math.max(1, Math.min(9, parseInt(params.get('laps') || '', 10) || TOTAL_LAPS));

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var minimap = document.getElementById('minimap');
  var mctx = minimap.getContext('2d');

  var hudLap = document.getElementById('hud-lap');
  var hudPos = document.getElementById('hud-pos');
  var hudSpeed = document.getElementById('hud-speed');
  var hudTime = document.getElementById('hud-time');
  var hudMsg = document.getElementById('hud-msg');
  var hudSub = document.getElementById('hud-sub');

  var track = TurboTrack.buildTrack();
  var cars = [];
  var state = 'title';       // title | countdown | racing | finished
  var countdownT = 0;
  var raceTime = 0;
  var lastLapTime = 0;
  var bestLapTime = 0;
  var lapStart = 0;
  var cam = { x: 0, y: 0 };
  var input = { up: false, down: false, left: false, right: false, steerX: 0, throttleMouse: false };
  var keys = {};
  var results = [];
  var beepCtx = null;

  function grid() {
    var carsOut = [];
    var defs = [
      { name: 'YOU', color: '#e8491d', number: 7, isPlayer: true, baseSpeed: 1 },
      { name: 'Mara', color: '#2563eb', number: 12, baseSpeed: 0.985 },
      { name: 'Juno', color: '#16a34a', number: 23, baseSpeed: 0.965 },
      { name: 'Pip', color: '#9333ea', number: 41, baseSpeed: 0.945 },
    ];
    for (var i = 0; i < defs.length; i++) {
      var at = TurboTrack.pointAt(track, -26 - i * 34);
      var car = TurboCars.makeCar(defs[i]);
      car.x = at.x;
      car.y = at.y;
      car.angle = at.angle;
      var near = TurboTrack.nearestOnTrack(track, car.x, car.y);
      car.lastIndex = near.index;
      carsOut.push(car);
    }
    return carsOut;
  }

  function beep(freq, dur) {
    try {
      if (!beepCtx) beepCtx = new (window.AudioContext || window.webkitAudioContext)();
      var o = beepCtx.createOscillator();
      var g = beepCtx.createGain();
      o.frequency.value = freq;
      o.connect(g);
      g.connect(beepCtx.destination);
      g.gain.setValueAtTime(0.12, beepCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, beepCtx.currentTime + dur);
      o.start();
      o.stop(beepCtx.currentTime + dur);
    } catch (e) { /* sound is decoration; a silent browser still races */ }
  }

  function fmt(t) {
    var m = Math.floor(t / 60);
    var s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  function ordinal(n) {
    return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n + 'th';
  }

  function positionOf(car) {
    var rank = 1;
    for (var i = 0; i < cars.length; i++) {
      var o = cars[i];
      if (o === car) continue;
      if (o.finished && !car.finished) rank++;
      else if (o.finished && car.finished) { if (o.finishTime < car.finishTime) rank++; }
      else if (!o.finished && !car.finished) {
        if (o.lap > car.lap || (o.lap === car.lap && o.dist > car.dist)) rank++;
      }
    }
    return rank;
  }

  function showTitle() {
    state = 'title';
    hudMsg.style.display = 'block';
    hudMsg.innerHTML = 'TURBO CIRCUIT';
    hudSub.style.display = 'block';
    hudSub.innerHTML = '3 laps · 4 cars · arrows / WASD to drive, mouse steers too<br>Press Enter or click to start' + (DEMO ? '<br>Demo autopilot is on' : '');
    updateHud();
  }

  function startRace() {
    cars = grid();
    results = [];
    raceTime = 0;
    lastLapTime = 0;
    bestLapTime = 0;
    lapStart = 0;
    state = 'countdown';
    countdownT = 3.2;
    hudMsg.style.display = 'block';
    hudMsg.innerHTML = '3';
    hudSub.style.display = 'none';
    beep(440, 0.15);
    updateHud();
  }

  function finishRace() {
    state = 'finished';
    var me = cars[0];
    if (!me.finished) {
      me.finished = true;
      me.finishTime = raceTime;
    }
    // Cars still on track get a projected finish so the table is complete.
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i];
      if (!c.finished) {
        var remain = Math.max(0, (LAPS * track.length) - c.dist);
        var pace = Math.max(120, Math.abs(c.speed) || 200);
        c.finished = true;
        c.finishTime = raceTime + remain / pace;
        c.projected = true;
      }
    }
    var order = cars.slice().sort(function (a, b) { return a.finishTime - b.finishTime; });
    var rows = order.map(function (c, i) {
      var tag = c.isPlayer ? ' (you)' : '';
      var proj = c.projected ? ' ~' : '';
      return (i + 1) + '. ' + c.name + tag + ' — ' + fmt(c.finishTime) + proj;
    });
    var place = order.indexOf(me) + 1;
    hudMsg.style.display = 'block';
    hudMsg.innerHTML = place === 1 ? 'YOU WIN!' : 'FINISH — ' + ordinal(place);
    hudSub.style.display = 'block';
    hudSub.innerHTML = rows.join('<br>') + '<br>Press R to race again';
    beep(880, 0.4);
    updateHud();
  }

  function updateHud() {
    var me = cars[0] || { lap: 0, speed: 0 };
    hudLap.textContent = 'LAP ' + Math.min(me.lap + 1, LAPS) + '/' + LAPS;
    hudPos.textContent = cars.length ? ordinal(positionOf(me)) : '—';
    hudSpeed.textContent = Math.round(Math.abs(me.speed) * 0.55) + ' km/h';
    hudTime.textContent = fmt(raceTime) + (bestLapTime ? ' · best ' + fmt(bestLapTime) : '');
  }

  function onLap(car) {
    if (!car.isPlayer) return;
    var t = raceTime - lapStart;
    lastLapTime = t;
    if (!bestLapTime || t < bestLapTime) bestLapTime = t;
    lapStart = raceTime;
    if (car.lap >= LAPS) finishRace();
    else {
      beep(660, 0.12);
      // Flash the new lap and its time across the screen, then clear it.
      hudMsg.style.display = 'block';
      hudMsg.innerHTML = 'LAP ' + (car.lap + 1) + '/' + LAPS + ' — ' + fmt(t);
      hudMsg.style.fontSize = '34px';
      setTimeout(function () {
        if (state === 'racing') { hudMsg.style.display = 'none'; hudMsg.style.fontSize = ''; }
      }, 1400);
    }
  }

  function step(dt) {
    if (state === 'countdown') {
      countdownT -= dt;
      var n = Math.ceil(countdownT);
      hudMsg.innerHTML = countdownT > 0.2 ? String(Math.max(1, n)) : 'GO!';
      if (countdownT <= 0.2 && !step.goBeeped) { beep(880, 0.35); step.goBeeped = true; }
      if (countdownT <= 0) {
        state = 'racing';
        hudMsg.style.display = 'none';
        step.goBeeped = false;
      }
      return;
    }
    if (state !== 'racing') return;
    raceTime += dt;
    var me = cars[0];
    // Demo autopilot: drive the player's car like an AI.
    var lapDone;
    if (DEMO) {
      lapDone = TurboCars.updateAI(me, dt, track, me.dist);
    } else {
      lapDone = TurboCars.updatePlayer(me, input, dt, track);
    }
    if (lapDone) onLap(me);
    for (var i = 1; i < cars.length; i++) {
      var c = cars[i];
      if (c.finished) continue;
      if (TurboCars.updateAI(c, dt, track, me.dist)) {
        if (c.lap >= LAPS) {
          c.finished = true;
          c.finishTime = raceTime;
          results.push(c);
        }
      }
    }
    TurboCars.collideCars(cars);
    // Camera chases the player, eased, clamped to the world.
    var tx = Math.max(VIEW_W / 2 - 60, Math.min(track.worldW - VIEW_W / 2 + 60, me.x - VIEW_W / 2));
    var ty = Math.max(VIEW_H / 2 - 60, Math.min(track.worldH - VIEW_H / 2 + 60, me.y - VIEW_H / 2));
    cam.x += (tx - cam.x) * Math.min(1, dt * 4);
    cam.y += (ty - cam.y) * Math.min(1, dt * 4);
    if (me.finished) finishRace();
    updateHud();
  }

  function draw() {
    // Grass.
    ctx.fillStyle = '#4d8f3f';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    for (var g = 0; g < 40; g++) {
      var gx = ((g * 173) % 1700) - cam.x;
      var gy = ((g * 311) % 1050) - cam.y;
      ctx.beginPath();
      ctx.arc(gx, gy, 26 + (g % 5) * 8, 0, Math.PI * 2);
      ctx.fill();
    }
    TurboTrack.drawTrack(ctx, track, cam);
    // Cars live in world coordinates: draw them through the camera transform.
    ctx.save();
    ctx.translate(-cam.x, -cam.y);
    for (var i = 0; i < cars.length; i++) TurboCars.drawCar(ctx, cars[i]);
    ctx.restore();
    // Speed lines when the player is flat out.
    var me = cars[0];
    if (me && Math.abs(me.speed) > 290) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2;
      for (var s = 0; s < 6; s++) {
        var lx = Math.random() * VIEW_W;
        var ly = Math.random() * VIEW_H;
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx - Math.cos(me.angle) * 46, ly - Math.sin(me.angle) * 46);
        ctx.stroke();
      }
    }
    // Position badge colours the leader's name; minimap lives in the HUD.
    TurboTrack.drawMinimap(mctx, track, cars, minimap.width, minimap.height);
  }

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    draw();
    requestAnimationFrame(frame);
  }

  window.addEventListener('keydown', function (e) {
    keys[e.key] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].indexOf(e.key) >= 0) e.preventDefault();
    input.up = keys.ArrowUp || keys.w || keys.W;
    input.down = keys.ArrowDown || keys.s || keys.S;
    input.left = keys.ArrowLeft || keys.a || keys.A;
    input.right = keys.ArrowRight || keys.d || keys.D;
    if (e.key === 'Enter' && (state === 'title' || state === 'finished')) startRace();
    if ((e.key === 'r' || e.key === 'R') && state === 'finished') startRace();
  });
  window.addEventListener('keyup', function (e) {
    keys[e.key] = false;
    input.up = keys.ArrowUp || keys.w || keys.W;
    input.down = keys.ArrowDown || keys.s || keys.S;
    input.left = keys.ArrowLeft || keys.a || keys.A;
    input.right = keys.ArrowRight || keys.d || keys.D;
  });
  canvas.addEventListener('mousemove', function (e) {
    var r = canvas.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width - 0.5;
    input.steerX = Math.max(-1, Math.min(1, x * 2.4));
  });
  canvas.addEventListener('mousedown', function () { input.throttleMouse = true; });
  window.addEventListener('mouseup', function () { input.throttleMouse = false; });
  canvas.addEventListener('click', function () {
    if (state === 'title' || state === 'finished') startRace();
  });

  // Test hook: the harness reads this, the game never writes it anywhere else.
  window.__race = {
    state: function () { return state; },
    cars: function () { return cars; },
    raceTime: function () { return raceTime; },
    laps: function () { return LAPS; },
    start: startRace,
  };

  cars = grid();
  var startAt = TurboTrack.pointAt(track, 0);
  cam.x = startAt.x - VIEW_W / 2;
  cam.y = startAt.y - VIEW_H / 2;
  showTitle();
  if (DEMO) startRace();
  requestAnimationFrame(frame);
})();
