// cars.js — the cars: player physics (accelerate, brake, steer, drift, grass)
// and the AI drivers that race the centreline. One job: move cars believably.

(function () {
  'use strict';

  var CAR_LEN = 34;
  var CAR_WID = 18;
  var CAR_RADIUS = 16;

  function makeCar(opts) {
    return {
      name: opts.name,
      color: opts.color,
      number: opts.number,
      isPlayer: !!opts.isPlayer,
      baseSpeed: opts.baseSpeed || 1,
      x: opts.x || 0,
      y: opts.y || 0,
      angle: opts.angle || 0,
      speed: 0,
      dist: 0,            // arc distance travelled this race (monotonic-ish)
      lastIndex: 0,       // centreline sample nearest last frame
      lap: 0,             // completed laps
      sectorsSeen: {},    // sector indices visited since the last line crossing
      finished: false,
      finishTime: 0,
      offTrack: false,
      drifting: false,
      smoke: [],          // dust puffs this car kicked up
    };
  }

  // Advance a car's lap bookkeeping from its nearest centreline sample.
  // Returns true the moment a valid lap is completed.
  function advanceLap(car, track, near) {
    var total = track.total;
    var delta = near.index - car.lastIndex;
    if (delta < -total / 2) delta += total;
    if (delta > total / 2) delta -= total;
    if (delta > 0) car.dist += delta * (track.length / total);
    car.lastIndex = near.index;
    var sector = Math.floor(near.index / (total / track.sectors));
    car.sectorsSeen[sector] = true;
    var lapsBefore = car.lap;
    var crossed = Math.floor(car.dist / track.length);
    if (crossed > car.lap) {
      var seen = Object.keys(car.sectorsSeen).length;
      if (seen >= track.sectors - 1) {
        car.lap = crossed;
        car.sectorsSeen = {};
      }
    }
    return car.lap > lapsBefore;
  }

  function clampSpeed(car, max) {
    if (car.speed > max) car.speed = max;
    if (car.speed < -95) car.speed = -95;
  }

  // A car that strays far off the road is put back on it, stopped, facing
  // the way the track goes: driving into the weeds should cost time, not
  // lose the race entirely. 220px is well past the grass verge.
  function keepOnRoad(car, track, near) {
    if (near.dist > 220) {
      var at = TurboTrack.pointAt(track, track.cum[near.index]);
      car.x = at.x;
      car.y = at.y;
      car.angle = at.angle;
      car.speed = 0;
      return true;
    }
    return false;
  }

  // Shared motion: point the car where it goes, roll it forward, drag it.
  function integrate(car, dt, track, near) {
    car.x += Math.cos(car.angle) * car.speed * dt;
    car.y += Math.sin(car.angle) * car.speed * dt;
    // Rolling drag, and a much heavier drag on the grass.
    car.speed -= car.speed * (car.offTrack ? 1.15 : 0.28) * dt;
    if (Math.abs(car.speed) < 2) car.speed = 0;
    car.offTrack = near.dist > track.halfWidth + 4;
    if (car.offTrack && Math.abs(car.speed) > 60 && Math.random() < 0.5) {
      car.smoke.push({ x: car.x - Math.cos(car.angle) * 14, y: car.y - Math.sin(car.angle) * 14, life: 0.5, max: 0.5 });
    }
    for (var i = car.smoke.length - 1; i >= 0; i--) {
      car.smoke[i].life -= dt;
      if (car.smoke[i].life <= 0) car.smoke.splice(i, 1);
    }
  }

  // Player input: { up, down, left, right, steerX (-1..1 mouse), throttleMouse }
  function updatePlayer(car, input, dt, track) {
    var near = TurboTrack.nearestOnTrack(track, car.x, car.y);
    var top = car.offTrack ? 165 : 345;
    var steer = 0;
    if (input.left) steer -= 1;
    if (input.right) steer += 1;
    if (input.steerX) steer += input.steerX;
    steer = Math.max(-1, Math.min(1, steer));
    // Steering bites only while moving, and less at very high speed.
    var spd = Math.abs(car.speed);
    var grip = Math.min(1, spd / 70) * (spd > 260 ? 0.62 : 1);
    car.angle += steer * 2.7 * grip * dt * (car.speed < 0 ? -1 : 1);
    if (input.up || input.throttleMouse) car.speed += 300 * dt;
    if (input.down) car.speed -= 460 * dt;
    clampSpeed(car, top);
    // Hard steering at speed breaks the rear loose: drift, dust, slower exit.
    car.drifting = Math.abs(steer) > 0.85 && spd > 210 && !car.offTrack;
    if (car.drifting) {
      car.speed -= car.speed * 0.35 * dt;
      if (Math.random() < 0.6) {
        car.smoke.push({ x: car.x - Math.cos(car.angle) * 16, y: car.y - Math.sin(car.angle) * 16, life: 0.45, max: 0.45 });
      }
    }
    integrate(car, dt, track, near);
    var near2 = TurboTrack.nearestOnTrack(track, car.x, car.y);
    keepOnRoad(car, track, near2);
    var near3 = TurboTrack.nearestOnTrack(track, car.x, car.y);
    return advanceLap(car, track, near3);
  }

  // AI: chase a point a little way up the centreline, braking for corners.
  function updateAI(car, dt, track, playerDist) {
    var near = TurboTrack.nearestOnTrack(track, car.x, car.y);
    var ahead = 150 + Math.abs(car.speed) * 0.45;
    var s = track.cum[near.index];
    var target = TurboTrack.pointAt(track, s + ahead);
    var want = Math.atan2(target.y - car.y, target.x - car.x);
    var diff = want - car.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    var spd = Math.abs(car.speed);
    car.angle += Math.max(-1, Math.min(1, diff * 2.2)) * 2.4 * Math.min(1, spd / 60 + 0.25) * dt;
    // Cornering speed: the tighter the road ahead, the slower.
    var curv = TurboTrack.curvatureAhead(track, s, 170);
    var cornerTop = 330 - Math.min(210, curv * 90000);
    var top = Math.max(135, cornerTop) * car.baseSpeed;
    // Rubber band: a car far behind the player gets a little help, one far
    // ahead eases off, so the field stays close for a whole race.
    var gap = playerDist - car.dist;
    if (gap > 500) top *= 1.07;
    else if (gap < -500) top *= 0.94;
    if (car.offTrack) top = Math.min(top, 165);
    if (car.speed < top) car.speed += 285 * dt;
    else car.speed -= 200 * dt;
    clampSpeed(car, top);
    integrate(car, dt, track, near);
    var near2 = TurboTrack.nearestOnTrack(track, car.x, car.y);
    keepOnRoad(car, track, near2);
    var near3 = TurboTrack.nearestOnTrack(track, car.x, car.y);
    return advanceLap(car, track, near3);
  }

  // Two cars that touch push apart and trade a little speed.
  function collideCars(cars) {
    for (var i = 0; i < cars.length; i++) {
      for (var j = i + 1; j < cars.length; j++) {
        var a = cars[i];
        var b = cars[j];
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var d = Math.hypot(dx, dy);
        var min = CAR_RADIUS * 2 - 4;
        if (d > 0.01 && d < min) {
          var nx = dx / d;
          var ny = dy / d;
          var push = (min - d) / 2;
          a.x -= nx * push; a.y -= ny * push;
          b.x += nx * push; b.y += ny * push;
          var rel = (b.speed - a.speed) * 0.25;
          a.speed += rel;
          b.speed -= rel;
        }
      }
    }
  }

  function drawCar(ctx, car) {
    var i;
    ctx.save();
    // Dust first, under the car.
    for (i = 0; i < car.smoke.length; i++) {
      var p = car.smoke[i];
      ctx.globalAlpha = (p.life / p.max) * 0.45;
      ctx.fillStyle = '#cbb98f';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5 + (1 - p.life / p.max) * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);
    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.roundRect(-CAR_LEN / 2 + 2, -CAR_WID / 2 + 3, CAR_LEN, CAR_WID, 6);
    ctx.fill();
    // Body: nose, cabin, rear wing, number.
    ctx.fillStyle = car.color;
    ctx.beginPath();
    ctx.roundRect(-CAR_LEN / 2, -CAR_WID / 2, CAR_LEN, CAR_WID, 6);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.roundRect(-CAR_LEN / 2 + 3, -CAR_WID / 2 + 2, 10, CAR_WID - 4, 4);
    ctx.fill();
    ctx.fillStyle = '#1c2430';
    ctx.beginPath();
    ctx.roundRect(-4, -CAR_WID / 2 + 3, 12, CAR_WID - 6, 4);
    ctx.fill();
    ctx.fillStyle = car.color;
    ctx.fillRect(-CAR_LEN / 2 - 3, -CAR_WID / 2 - 2, 4, CAR_WID + 4);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(car.number), -10, 0);
    ctx.restore();
  }

  window.TurboCars = {
    makeCar: makeCar,
    updatePlayer: updatePlayer,
    updateAI: updateAI,
    collideCars: collideCars,
    drawCar: drawCar,
    CAR_RADIUS: CAR_RADIUS,
  };
})();
