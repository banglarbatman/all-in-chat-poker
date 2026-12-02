/* ============================================================
   table — the felt. Canvas scene, no game logic.
   ============================================================ */
var Scene = (function(){
  var cv = null, ctx = null, W = 800, H = 300, dpr = 1, playHit = null;
  var born = 0, boardStamp = 0;
  var flashText = '', flashUntil = 0;
  var winners = [];

  function init(){
    cv = $('felt');
    if(!cv) return;
    ctx = cv.getContext('2d');
    born = Date.now();
    resize();
    window.addEventListener('resize', function(){ resize(); paint(); });
  }
  function resize(){
    if(!cv) return;
    var r = cv.getBoundingClientRect();
    dpr = Math.min(3, window.devicePixelRatio || 1);
    var w = Math.max(200, r.width), h = Math.max(90, r.height);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(cv.width / W, cv.height / H);
  }
  function now(){ return Date.now(); }

  function rr(x, y, w, h, r){
    r = Math.min(r, h / 2, w / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function font(size, weight, mono){
    ctx.font = (weight || 700) + ' ' + size + 'px ' +
      (mono ? '"SF Mono",ui-monospace,Menlo,monospace' : '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif');
  }
  function chip(x, y, r, col){
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = col; ctx.fill();
    ctx.lineWidth = r * 0.22; ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.stroke();
  }
  function fmt(n){
    n = Math.round(n || 0);
    if(n >= 1000) return n % 1000 === 0 ? (n / 1000) + 'k' : (n / 1000).toFixed(1) + 'k';
    return String(n);
  }

  /* ---------- cards ---------- */
  function card(x, y, w, h, c, opt){
    opt = opt || {};
    var red = c != null && isRed(c);
    if(opt.back){
      var g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, '#203c58'); g.addColorStop(1, '#132538');
      rr(x, y, w, h, Math.max(3, w * 0.09)); ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.save(); ctx.globalAlpha *= 0.55;
      ctx.strokeStyle = '#7fd7c4'; ctx.lineWidth = 1;
      for(var k = -h; k < w; k += 7){
        ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke();
      }
      ctx.restore();
      font(w * 0.38, 800); ctx.fillStyle = '#9fe3d4';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('\u2660', x + w / 2, y + h / 2 + 1);
      return;
    }
    if(c == null) return;
    rr(x, y, w, h, Math.max(3, w * 0.09));
    ctx.fillStyle = '#fcfdfe'; ctx.fill();
    ctx.strokeStyle = opt.glow ? '#ffd479' : 'rgba(0,0,0,.22)';
    ctx.lineWidth = opt.glow ? 2.6 : 1;
    ctx.stroke();
    var col = red ? '#bf3427' : '#16212c';
    font(w * 0.36, 800, true); ctx.fillStyle = col;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(RNAME[rk(c)], x + w * 0.09, y + h * 0.06);
    ctx.save();
    ctx.translate(x + w * 0.91, y + h * 0.94); ctx.rotate(Math.PI);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    font(w * 0.27, 800, true);
    ctx.fillText(RNAME[rk(c)], 0, 0);
    ctx.restore();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    font(w * 0.44, 400);
    ctx.fillText(SUIT[st(c)], x + w / 2, y + h * 0.56);
  }

  /* ---------- chrome ---------- */
  function rail(){
    rr(8, 6, W - 16, H - 12, 26);
    var rg = ctx.createLinearGradient(0, 0, 0, H);
    rg.addColorStop(0, '#4a3021'); rg.addColorStop(1, '#21140d');
    ctx.fillStyle = rg; ctx.fill();
    rr(20, 16, W - 40, H - 32, 20);
    var fg = ctx.createRadialGradient(W / 2, H * 0.38, 20, W / 2, H * 0.5, W * 0.62);
    fg.addColorStop(0, '#185A48'); fg.addColorStop(1, '#0a2d25');
    ctx.fillStyle = fg; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 2; ctx.stroke();
    rr(34, 28, W - 68, H - 56, 14);
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1; ctx.stroke();
  }

  /* the empty room's only affordance: one gold chip, tap it to start */
  function drawPlay(){
    var cx = W / 2, cy = H / 2 + 6, r = 44;
    var t = (Date.now() % 2400) / 2400;
    var pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
    playHit = { x: cx, y: cy, r: r + 16 };
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r + 14 + pulse * 6, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(240,193,75,' + (0.10 + 0.10 * (1 - pulse)) + ')';
    ctx.lineWidth = 6; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    var g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
    g.addColorStop(0, '#ffd479'); g.addColorStop(1, '#e0a92f');
    ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r - 5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12,22,19,.92)'; ctx.fill();
    /* play triangle */
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 15); ctx.lineTo(cx + 17, cy); ctx.lineTo(cx - 9, cy + 15);
    ctx.closePath(); ctx.fillStyle = '#ffd479'; ctx.fill();
    font(11, 800, true); ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.textAlign = 'center'; ctx.fillText('TAP TO START', cx, cy + r + 26);
    ctx.restore();
  }
  function hitPlay(x, y){
    if(!playHit) return false;
    var dx = x - playHit.x, dy = y - playHit.y;
    return (dx * dx + dy * dy) <= playHit.r * playHit.r;
  }

  function seatPlate(s, x, y, w, opt){
    opt = opt || {};
    var on = opt.active, win = opt.win, folded = s && s.folded, out = s && !s.inHand;
    ctx.save();
    if(folded || out) ctx.globalAlpha = 0.45;
    if(win){
      ctx.shadowColor = 'rgba(240,193,75,.85)'; ctx.shadowBlur = 16;
    }
    rr(x - w / 2, y, w, 40, 11);
    ctx.fillStyle = win ? 'rgba(240,193,75,.26)' : on ? 'rgba(240,193,75,.17)' : 'rgba(0,0,0,.36)';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = win ? '#ffd479' : on ? 'rgba(240,193,75,.9)' : 'rgba(255,255,255,.12)';
    ctx.lineWidth = win ? 2.6 : on ? 1.8 : 1;
    ctx.stroke();
    ctx.beginPath(); ctx.arc(x - w / 2 + 21, y + 20, 12, 0, Math.PI * 2);
    ctx.fillStyle = (s && s.kind === 'human') ? 'rgba(79,195,169,.30)' : 'rgba(255,255,255,.13)';
    ctx.fill();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    font(12, 600); ctx.fillStyle = '#eef8f3';
    ctx.fillText(s && s.av ? s.av : (s ? s.name.slice(0, 1).toUpperCase() : '?'), x - w / 2 + 21, y + 21);
    ctx.textAlign = 'left';
    font(13, 800); ctx.fillStyle = '#f0f8f4';
    var nm = s ? s.name : '';
    var q = w > 130 ? nm : nm.slice(0, 9);
    ctx.fillText(q, x - w / 2 + 39, y + 15);
    /* a live human gets a dot; bots get nothing, so the table reads at a glance */
    if(s && s.kind === 'human'){
      ctx.beginPath(); ctx.arc(x - w / 2 + 39 + ctx.measureText(q).width + 7, y + 11, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = s.connected === false ? 'rgba(255,255,255,.35)' : '#4fc3a9'; ctx.fill();
    }
    font(12, 700, true); ctx.fillStyle = on ? '#ffd479' : '#9fe3cf';
    ctx.fillText(s ? fmt(s.stack) : '', x - w / 2 + 39, y + 30);
    if(s && s.allin && !folded){
      font(9, 800, true); ctx.fillStyle = '#ff9b7b';
      ctx.textAlign = 'right';
      ctx.fillText('ALL IN', x + w / 2 - 10, y + 30);
      ctx.textAlign = 'left';
    } else if(s && s.lastAction && !folded){
      var t = { check:'CHECK', call:'CALL', raise:'RAISE', bet:'BET' }[s.lastAction];
      if(t){
        font(9, 800, true); ctx.fillStyle = 'rgba(255,255,255,.62)';
        ctx.textAlign = 'right';
        ctx.fillText(t, x + w / 2 - 10, y + 30);
        ctx.textAlign = 'left';
      }
    }
    ctx.restore();
  }

  function betChip(s, x, y){
    if(!s || !s.committed) return;
    ctx.save();
    chip(x, y, 9, '#f0c14b');
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    ctx.beginPath(); ctx.arc(x, y, 5.4, 0, Math.PI * 2); ctx.fill();
    font(11, 800, true); ctx.fillStyle = '#ffe9a8';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(fmt(s.committed), x + 14, y + 1);
    ctx.restore();
  }

  function dealerBadge(x, y){
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#f7f4ec'; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.2; ctx.stroke();
    font(10, 800, true); ctx.fillStyle = '#22303c';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('D', x, y + 0.5);
  }

  /* ---------- main paint ---------- */
  function paint(){
    if(!ctx) return;
    ctx.clearRect(0, 0, W, H);
    rail();
    if(state.idlePlay){ drawPlay(); return; }
    if(!state.seats || !state.seats.length) return;

    var opps = [];
    for(var i = 0; i < state.seats.length; i++) if(i !== state.hero) opps.push(i);
    /* seats spread evenly: 5 opponents used to fall through to a 4-slot layout
       and the fifth plate was simply never drawn */
    var xs = [];
    for(var q = 0; q < opps.length; q++) xs.push(W * (q + 1) / (opps.length + 1));
    var pw = opps.length <= 3 ? 150 : (opps.length === 4 ? 140 : 124);

    for(var k = 0; k < opps.length; k++){
      var s = state.seats[opps[k]];
      var px = xs[k], py = 10;
      seatPlate(s, px, py, pw, { active: state.phase === 'hand' && state.toAct === opps[k],
                                  win: state.street === 'showdown' && winners.indexOf(opps[k]) >= 0 });
      if(state.button === opps[k]) dealerBadge(px + pw / 2 - 13, py + 12);
      if(s.inHand && !s.folded && state.phase !== 'idle'){
        var show = state.street === 'showdown' && !s.folded;
        var glow = winners.indexOf(opps[k]) >= 0;
        card(px - 30, py + 45, 27, 38, s.hole[0], { back: !show, glow: glow });
        card(px + 3, py + 45, 27, 38, s.hole[1], { back: !show, glow: glow });
      }
      betChip(s, px + 44, py + 62);
    }

    /* board: fixed slots, cards appear in place */
    var n = state.board.length;
    var cw = 62, ch = 86, gap = 9;
    var x0 = (W - (5 * cw + 4 * gap)) / 2, y0 = 92;
    for(var b = 0; b < n; b++){
      var age = now() - boardStamp;
      var sc = age < 170 ? 0.88 + 0.12 * (age / 170) : 1;
      var cx = x0 + b * (cw + gap);
      ctx.save();
      ctx.globalAlpha = age < 120 ? Math.max(0.25, age / 120) : 1;
      ctx.translate(cx + cw / 2, y0 + ch / 2); ctx.scale(sc, sc);
      ctx.translate(-(cx + cw / 2), -(y0 + ch / 2));
      card(cx, y0, cw, ch, state.board[b]);
      ctx.restore();
    }

    /* hero */
    var hero = state.seats[state.hero];
    var hw = 68, hh = 96, hgap = 10;
    var hx0 = (W - (2 * hw + hgap)) / 2, hy = H - hh - 12;
    if(hero && hero.hole.length){
      ctx.save();
      font(10, 800, true); ctx.fillStyle = 'rgba(247,212,130,.95)';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText('Y O U R   H A N D', W / 2, hy - 6);
      ctx.restore();
      for(var z = 0; z < 2; z++){
        var lift = (state.toAct === state.hero && state.phase === 'hand') ? -2 : 0;
        card(hx0 + z * (hw + hgap), hy + lift, hw, hh, hero.folded ? null : hero.hole[z],
             { glow: winners.indexOf(state.hero) >= 0 });
      }
    }
    if(hero){
      seatPlate(hero, 88, H - 50, 140, { active: state.toAct === state.hero && state.phase === 'hand',
                                         win: state.street === 'showdown' && winners.indexOf(state.hero) >= 0 });
      if(state.button === state.hero) dealerBadge(88 + 140 / 2 - 13, H - 50 + 12);
      betChip(hero, W / 2 + 118, H - 34);
    }

    if(flashText && now() < flashUntil){
      var a = Math.min(1, (flashUntil - now()) / 400);
      ctx.save(); ctx.globalAlpha = a;
      font(30, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var tw = ctx.measureText(flashText).width;
      rr(W / 2 - tw / 2 - 16, 128, tw + 32, 46, 12);
      ctx.fillStyle = 'rgba(6,26,21,.88)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,212,121,.6)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#ffe3a3';
      ctx.fillText(flashText, W / 2, 152);
      ctx.restore();
    }
  }

  function flash(txt){
    flashText = String(txt || '').toUpperCase();
    flashUntil = now() + 1100;
    paint();
    setTimeout(paint, 1150);
  }
  function setWinners(list){ winners = list || []; paint(); }
  function reset(){ winners = []; flashText = ''; born = Date.now(); }
  function markBoard(t){
    boardStamp = t || now();
    /* paint a short reveal: the felt only repaints on events, so without this the
       new cards stay at the first frame's alpha until the next action */
    var t0 = now();
    (function tick(){
      paint();
      if(now() - t0 < 240 && typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
    })();
  }

  return { init: init, paint: paint, resize: resize, flash: flash, setWinners: setWinners, hitPlay: hitPlay,
           reset: reset, markBoard: markBoard, fmt: fmt };
})();
