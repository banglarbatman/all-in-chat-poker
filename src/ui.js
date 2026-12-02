/* ============================================================
   ui — thread, dock, sheets, composer, boot
   ============================================================ */
var $ = function(id){ return document.getElementById(id); };
var esc = function(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });
};
var cleanName = function(s){
  return String(s || '').replace(/[<>"'&`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
};

var UI = (function(){
  var thread, acts, chips, dock, clockbar, clockfill, card, toastEl;
  var rebuyCb = null, opts = null, lastStats = { hands:0, won:0, lost:0 };
  var PREFS_KEY = 'allin.prefs.v1';

  function prefs(){
    try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch(e){ return {}; }
  }
  function savePrefs(p){
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch(e){}
  }

  function scrollDown(){
    thread.scrollTop = thread.scrollHeight;
  }
  function timeNow(){
    var d = new Date();
    return d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
  }
  function fmt(n){ return Scene.fmt(n); }

  /* ---------- thread primitives ---------- */
  function sys(text, kind){
    var d = document.createElement('div');
    d.className = 'sys' + (kind === 'warn' ? ' warn' : '');
    d.innerHTML = text;                     /* every caller passes escaped content */
    thread.appendChild(d); scrollDown();
    return d;
  }
  function pill(text){
    var d = document.createElement('div');
    d.className = 'pill'; d.textContent = text;
    thread.appendChild(d); scrollDown();
    return d;
  }
  function actline(seat, kind, amount, allin){
    var s = state.seats[seat] || { name:'?' };
    var hero = seat === state.hero;   /* second person reads wrong in the third: "you calls" */
    var verb = hero
      ? (kind === 'fold' ? 'fold' : kind === 'check' ? 'check' : kind === 'call' ? 'call'
         : kind === 'bet' ? 'bet' : kind === 'raise' ? 'raise to' : kind)
      : (kind === 'fold' ? 'folds' : kind === 'check' ? 'checks' : kind === 'call' ? 'calls'
         : kind === 'bet' ? 'bets' : kind === 'raise' ? 'raises to' : kind);
    var amt = (kind === 'check' || kind === 'fold') ? '' :
              '<span class="am">' + fmt(amount) + '</span>' + (allin ? ' <span class="am">all in</span>' : '');
    var d = document.createElement('div');
    d.className = 'actline ' + kind;
    d.innerHTML = '<span class="nm">' + esc(s.name) + '</span> ' + verb + ' ' + amt;
    thread.appendChild(d); scrollDown();
  }
  function chat(seat, text, o){
    o = o || {};
    var s = state.seats[seat] || {};
    var nm = o.name || s.name || '?';
    var row = document.createElement('div');
    row.className = 'msg' + (o.kind === 'bot' ? ' bot' : ' human');
    var av = document.createElement('div');
    av.className = 'av' + (o.kind === 'human' ? ' hm' : '');
    av.textContent = o.kind === 'human' ? nm.slice(0, 1).toUpperCase() : (s.av || nm.slice(0, 1));
    var b = document.createElement('div');
    b.className = 'bub';
    b.innerHTML = '<span class="un">' + esc(nm) + '</span>' + esc(text) +
                  '<span class="tm">' + timeNow() + '</span>';
    row.appendChild(av); row.appendChild(b);
    thread.appendChild(row); scrollDown();
    return row;
  }
  function say(text){
    var row = document.createElement('div');
    row.className = 'msg self';
    var b = document.createElement('div');
    b.className = 'bub';
    b.innerHTML = esc(text) + '<span class="tm">' + timeNow() + '</span>';
    row.appendChild(b);
    thread.appendChild(row); scrollDown();
  }
  function typing(seat){
    var s = state.seats[seat] || { name:'?' };
    var row = document.createElement('div');
    row.className = 'msg';
    var av = document.createElement('div');
    av.className = 'av'; av.textContent = s.av || '?';
    var b = document.createElement('div');
    b.className = 'bub typing';
    b.innerHTML = '<i></i><i></i><i></i>';
    row.appendChild(av); row.appendChild(b);
    thread.appendChild(row); scrollDown();
    return row;
  }
  function street(name, cards){
    var cs = (cards || []).map(function(c){
      var red = isRed(c);
      return '<span style="color:' + (red ? '#ff9a8b' : '#cfe3da') + ';font-family:var(--mono)">' +
             RNAME[rk(c)] + SUIT[st(c)] + '</span>';
    }).join(' ');
    sys('<b>' + name.toUpperCase() + '</b> &nbsp;' + cs);
  }
  function showdown(e){
    var rows = [];
    (e.hands || []).forEach(function(h){
      var win = false;
      (e.detail || []).forEach(function(d){ if(d.winners.indexOf(h.seat) >= 0) win = true; });
      rows.push('<div class="hcard' + (win ? ' win' : '') + '">' + esc(h.name) + ': <b>' +
        h.hole.map(function(c){ return RNAME[rk(c)] + SUIT[st(c)]; }).join(' ') + '</b> &middot; ' +
        esc(h.hand ? cap(h.hand.name) : '') + '</div>');
    });
    var d = document.createElement('div');
    d.className = 'handsum';
    d.innerHTML = rows.join('');
    thread.appendChild(d); scrollDown();
    var side = (e.detail || []).filter(function(x){ return x.side && x.winners.length > 1; });
    if(side.length) sys('Side pot split ' + side.length + ' way' + (side.length > 1 ? 's' : '') + '.');
  }
  function uncontested(e){
    var s = state.seats[e.seat] || { name:'?' };
    sys('<b>' + esc(s.name) + '</b> takes it \u2014 everyone else folded');
  }
  function award(awards, detail){
    var parts = [];
    for(var k in awards){
      var s = state.seats[k] || { name:'?' };
      parts.push(esc(s.name) + ' <b>' + fmt(awards[k]) + '</b>');
    }
    if(!parts.length) return;
    sys(parts.join(' &nbsp;·&nbsp; ') + ' &nbsp;pulled from the pot');
    for(var j = 0; j < state.seats.length; j++) state.seats[j].invested = 0;
    state.pot = 0;
    updateHud();
  }
  /* ---------- the empty room ---------- */
  var idlePulse = null;
  function idle(){
    state.idlePlay = true; state.seats = []; state.board = []; state.pot = 0;
    state.street = 'pre'; state.phase = 'idle'; state.hero = 0; state.toAct = -1;
    thread.innerHTML = '';
    chips.innerHTML = ''; acts.style.display = 'none'; setClock(0);
    $('hudHand').textContent = ''; $('hudHandName').textContent = '';
    $('hudPot').style.display = 'none';
    $('subline').textContent = 'tap the chip to start';
    Scene.paint();
    if(!idlePulse) idlePulse = setInterval(function(){
      if(!state.idlePlay){ clearInterval(idlePulse); idlePulse = null; return; }
      Scene.paint();
    }, 140);
  }
  function startSheet(){
    var n = '';
    try { n = localStorage.getItem('allin.name') || ''; } catch(e){}
    $('startName').value = n || '';
    $('startSheet').classList.add('on'); $('veil').classList.add('on');
  }
  function closeStart(){
    $('startSheet').classList.remove('on'); $('veil').classList.remove('on');
  }
  function startName(){
    var v = ($('startName') || {}).value || '';
    v = v.trim().slice(0, 16) || 'You';
    try { localStorage.setItem('allin.name', v); } catch(e){}
    return v;
  }

  /* ---------- live table ---------- */
  function netReset(r, me){
    state.idlePlay = false;
    $('hudPot').style.display = '';
    if(idlePulse){ clearInterval(idlePulse); idlePulse = null; }
    thread.innerHTML = '';
    $('subline').textContent = (r.private ? 'private table' : r.name) + ' \u00b7 ' +
      r.humans + '/' + r.maxSeats + ' at the table';
    $('hudHand').textContent = 'LIVE';
    $('hudHandName').textContent = '';
    chips.innerHTML = '';
    acts.style.display = 'none';
    setClock(0);
  }
  function netBar(st, mySeat){
    if(!st) return;
    if(mySeat < 0){
      chips.innerHTML = '';
      var b = document.createElement('button');
      b.className = 'chip go'; b.textContent = 'Take a seat \u2192';
      b.onclick = function(){ Net.sit((state.seats[0] && '') || undefined); };
      chips.appendChild(b);
      if(dock) dock.style.display = 'block';
      return;
    }
    if(st.phase === 'hand' && st.toAct === mySeat) return;   /* heroTurn owns the dock */
    if(!acts.style.display || acts.style.display === 'none'){
      chips.innerHTML = '';
      ['nice hand', 'brb', '\uD83D\uDE02'].forEach(function(t){
        var b = document.createElement('button');
        b.className = 'chip'; b.textContent = t;
        b.onclick = function(){ Net.chat(t); };
        chips.appendChild(b);
      });
      if(dock) dock.style.display = 'block';
    }
  }

  function handStart(n){
    $('hudHand').textContent = 'HAND ' + n;
  }
  function stats(s){
    lastStats = s;
  }
  function status(text){
    $('subline').textContent = text;
  }

  /* ---------- hud ---------- */
  function updateHud(){
    var pot = 0;
    for(var i = 0; i < state.seats.length; i++) pot += state.seats[i].invested;
    $('hudPot').innerHTML = '<i>POT</i>' + fmt(pot);
    var hero = state.seats[state.hero];
    var hn = '';
    if(hero && state.phase === 'hand' && !hero.folded){
      var cards = hero.hole.concat(state.board);
      if(state.board.length >= 3 && hero.hole.length === 2){
        var h = eval7(cards);
        hn = h.name.split(' \u00b7 ')[0];
      } else if(hero.hole.length === 2){
        var a = hero.hole[0], b = hero.hole[1];
        hn = RNAME[rk(a)] + RNAME[rk(b)] + (st(a) === st(b) ? ' suited' : ' offsuit');
      }
    }
    var el = $('hudHandName');
    el.textContent = hn;
    el.className = 'hudhand' + (/high|nothing/i.test(hn) ? ' warn' : '');
  }

  /* ---------- setup ---------- */
  function currentOpts(){
    var p = prefs();
    return {
      name: cleanName(p.name || 'You') || 'You',
      sb: p.sb || 25, bb: (p.sb || 25) * 2,
      seats: p.seats || 4, players: p.seats || 4,
      diff: p.diff || 'sharp', talk: p.talk === false ? false : true,
      sound: p.sound !== false,
      stack: (p.sb || 25) * 80
    };
  }

  function home(){
    var o = currentOpts();
    thread.innerHTML = '';
    var d = document.createElement('div');
    d.className = 'welcome';
    d.innerHTML =
      '<div class="k">\u2660 \u2665 \u2666 \u2663</div>' +
      '<h2>All In</h2>' +
      '<p>No-limit hold\u2019em against ' + (o.seats - 1) + ' regulars. The chat runs the whole time \u2014 ' +
      'talk, needle, or sit quiet and take their chips.<br>' +
      '<span style="color:#6f8880;font-family:var(--mono);font-size:11px">' +
      o.sb + '/' + (o.sb * 2) + ' blinds \u00b7 ' + fmt(o.stack) + ' stack \u00b7 ' +
      (DIFFS[o.diff] ? DIFFS[o.diff].name : o.diff) + ' bots</span></p>' +
      '<div class="row"><button class="btn go" id="sitBtn">Sit down</button>' +
      '<button class="btn ghost" id="editBtn">Setup</button></div>';
    thread.appendChild(d);
    $('sitBtn').onclick = function(){ startTable(currentOpts()); };
    $('editBtn').onclick = function(){ openSetup(); };
    $('subline').textContent = 'hold\u2019em · ' + o.seats + ' seats';
    $('hudPot').innerHTML = '<i>POT</i>0';
    $('hudHand').textContent = 'TABLE CLOSED';
    $('hudHandName').textContent = '';
    chips.innerHTML = '';
    acts.style.display = 'none';
    updateHud();
    Scene.reset(); Scene.paint();
  }

  function fillSetup(){
    var o = currentOpts();
    $('setName').value = o.name;
    seg('setStakes', 'sb', String(o.sb));
    seg('setSeats', 'seats', String(o.seats));
    seg('setDiff', 'diff', o.diff);
    seg('setTalk', 'talk', o.talk ? '1' : '0');
  }
  function seg(id, key, val){
    var box = $(id);
    Array.prototype.forEach.call(box.querySelectorAll('button'), function(b){
      b.classList.toggle('on', b.dataset[key] === val);
    });
  }
  function openSetup(){
    fillSetup();
    $('setupSheet').classList.add('on');
    $('veil').classList.add('on');
  }
  function openTable(){
    var r = (typeof Net !== 'undefined' && Net.room()) || null;
    var me = (typeof Net !== 'undefined') ? Net.me() : { seat:-1 };
    $('tsSub').textContent = (r ? (r.private ? 'private table' : r.name) : 'table') +
      ' \u00b7 ' + (r ? r.humans + '/' + r.maxSeats : '?') + ' at the table' +
      (me.seat >= 0 ? ' \u00b7 you are in seat ' + (me.seat + 1) : ' \u00b7 watching');
    $('tableSheet').classList.add('on');
    $('veil').classList.add('on');
  }
  function closeTable(){
    $('tableSheet').classList.remove('on');
    $('veil').classList.remove('on');
  }

  function closeSetup(){
    $('setupSheet').classList.remove('on');
    $('raiseSheet').classList.remove('on');
    $('veil').classList.remove('on');
  }

  function startTable(o){
    opts = o;
    Game.stop();
    closeSetup();
    Game.begin({
      name: o.name, sb: o.sb, bb: o.sb * 2, stack: o.stack,
      players: o.seats, diff: o.diff, talk: o.talk
    });
    if(state.sound){ try { var c = new (window.AudioContext || window.webkitAudioContext)(); if(c.state === 'suspended') c.resume(); } catch(e){} }
  }

  /* ---------- dock ---------- */
  function clearDock(){
    acts.style.display = 'none';
    chips.innerHTML = '';
    setClock(0);
  }
  function setDock(mode){
    if(mode === 'idle'){ acts.style.display = 'none'; }
  }
  function quickReplies(list){
    chips.innerHTML = '';
    (list || []).forEach(function(t){
      var b = document.createElement('button');
      b.className = 'chip'; b.textContent = t;
      b.onclick = function(){ Game.playerSays(t); };
      chips.appendChild(b);
    });
  }

  function heroTurn(lg, ms){
    acts.style.display = 'grid';
    toast('your turn');
    if(navigator.vibrate) try { navigator.vibrate(18); } catch(e){}
    chips.innerHTML = '';
    var call = $('btnCall'), fold = $('btnFold'), raise = $('btnRaise');
    if(lg.canCheck){
      call.innerHTML = 'CHECK<small>free</small>';
    } else {
      call.innerHTML = 'CALL<small>' + fmt(lg.toCall) + (lg.allin ? ' · all in' : '') + '</small>';
    }
    fold.innerHTML = 'FOLD<small>' + (lg.canCheck ? 'free' : 'lose ' + fmt(state.seats[state.hero].committed)) + '</small>';
    raise.disabled = !lg.canRaise;
    raise.innerHTML = lg.canRaise
      ? ((state.currentBet === 0 ? 'BET' : 'RAISE') + '<small>to ' + fmt(lg.minRaiseTo) + '</small>')
      : 'RAISE<small>closed</small>';

    fold.onclick = function(){ Game.heroAct('fold'); };
    call.onclick = function(){ Game.heroAct(lg.canCheck ? 'check' : 'call'); };
    raise.onclick = function(){ openRaise(lg); };
    updateHud();
    setTimeout(scrollDown, 60);
  }

  function exact(n){ return Number(n).toLocaleString('en-AU'); }
  function openRaise(lg){
    var box = $('raiseSheet');
    var range = $('raiseRange');
    var min = lg.minRaiseTo, max = lg.maxRaiseTo;
    var step = Math.max(1, Math.round(state.bb / 2));
    min = Math.ceil(min / step) * step;
    range.min = String(min); range.max = String(Math.max(min, max)); range.step = String(step);
    range.value = String(Math.min(max, min));
    $('raiseTitle').textContent = state.currentBet === 0 ? 'Bet' : 'Raise to';
    $('raiseSub').textContent = 'pot ' + fmt(potTotal()) + ' · your stack ' + fmt(state.seats[state.hero].stack);
    $('raiseGo').textContent = (state.currentBet === 0 ? 'BET ' : 'RAISE TO ') + fmt(range.value);
    $('raiseMin').textContent = 'min ' + fmt(min);
    $('raiseMax').textContent = 'all in ' + fmt(max);
    function paintPresets(v){
      Array.prototype.forEach.call(box.querySelectorAll('.presets button'), function(b){
        b.classList.toggle('on', b.dataset.frac === v);
      });
    }
    range.oninput = function(){
      var v = clamp(parseInt(range.value, 10) || min, min, max);
      $('raiseVal').textContent = exact(v);
      $('raiseWhy').textContent = v >= max ? 'all in' : '';
      $('raiseGo').textContent = (state.currentBet === 0 ? 'BET ' : 'RAISE TO ') + exact(v);
      paintPresets(null);
    };
    range.oninput();
    $('raiseVal').textContent = fmt(range.value);
    $('raiseWhy').textContent = parseInt(range.value, 10) >= max ? 'all in' : '';
    $('raiseGo').textContent = (state.currentBet === 0 ? 'BET ' : 'RAISE TO ') + fmt(range.value);
    paintPresets(null);

    Array.prototype.forEach.call(box.querySelectorAll('.presets button'), function(b){
      b.onclick = function(){
        var pot = potTotal();
        var toCall = lg.toCall || 0;
        var frac = parseFloat(b.dataset.frac);
        var v;
        if(frac > 5) v = max;
        else v = Math.round((state.currentBet + (pot + toCall) * frac) / step) * step;
        v = clamp(v, min, max);
        range.value = String(v);
        range.oninput();
        paintPresets(b.dataset.frac);
      };
    });

    box.classList.add('on');
    $('veil').classList.add('on');
  }

  function closeRaise(){
    $('raiseSheet').classList.remove('on');
    $('veil').classList.remove('on');
  }

  function setClock(frac){
    if(!clockbar) return;
    if(!frac || frac <= 0){ clockbar.classList.remove('on', 'low'); clockfill.style.transform = 'scaleX(1)'; return; }
    clockbar.classList.add('on');
    clockbar.classList.toggle('low', frac < 0.34);
    clockfill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, frac)) + ')';
  }

  function offerRebuy(cb){
    rebuyCb = cb;
    var d = document.createElement('div');
    d.className = 'welcome';
    d.innerHTML = '<h2 style="font-size:16px;margin:4px 0 6px">Stack gone</h2>' +
      '<p style="margin-bottom:12px">The table will keep your seat. Buy back in for ' +
      fmt(state.startStack) + '?</p>' +
      '<div class="row"><button class="btn go" id="rebuyBtn">Buy back in</button></div>';
    thread.appendChild(d); scrollDown();
    $('rebuyBtn').onclick = function(){ d.remove(); if(rebuyCb) rebuyCb(); };
  }

  function toast(msg){
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function(){ toastEl.classList.remove('on'); }, 1700);
  }

  function reset(o){
    thread.innerHTML = '';
    acts.style.display = 'none';
    chips.innerHTML = '';
    setClock(0);
    $('hudHand').textContent = 'HAND 1';
    $('subline').textContent = 'hold\u2019em · ' + state.seats.length + ' seats · ' + state.sb + '/' + state.bb;
    updateHud();
  }

  /* ---------- boot ---------- */
  function init(){
    thread = $('thread'); acts = $('acts'); chips = $('chips'); dock = $('dock');
    clockbar = $('clockbar'); clockfill = $('clockfill'); card = $('card'); toastEl = $('toast');
    Scene.init();

    var p = prefs();
    state.sound = p.sound !== false;
    $('soundBtn').textContent = state.sound ? '\uD83D\uDD0A' : '\uD83D\uDD07';
    $('soundBtn').onclick = function(){
      state.sound = !state.sound;
      $('soundBtn').textContent = state.sound ? '\uD83D\uDD0A' : '\uD83D\uDD07';
      var q = prefs(); q.sound = state.sound; savePrefs(q);
      toast(state.sound ? 'sound on' : 'sound off');
    };

    var canvas = $('felt');
    if(canvas){
      canvas.addEventListener('click', function(e){
        if(!state.idlePlay) return;
        var r = canvas.getBoundingClientRect();
        var x = (e.clientX - r.left) * 800 / Math.max(1, r.width);
        var y = (e.clientY - r.top) * 300 / Math.max(1, r.height);
        if(Scene.hitPlay(x, y)) startSheet();
      });
    }
    $('startBots').onclick = function(){ closeStart(); if(typeof Net !== 'undefined') Net.join('solo', startName()); };
    $('startPeople').onclick = function(){ closeStart(); if(typeof Net !== 'undefined') Net.join('public', startName()); };
    $('startClose').onclick = closeStart;
    $('menuBtn').onclick = function(){
      if(state.idlePlay) return startSheet();
      if(typeof Net !== 'undefined' && Net.online()) openTable(); else openSetup();
    };
    $('tsSit').onclick = function(){ var n = ''; try { n = localStorage.getItem('allin.name') || ''; } catch(e){} Net.sit(n || 'You'); closeTable(); };
    $('tsStand').onclick = function(){ Net.stand(); closeTable(); };
    $('tsClose').onclick = closeTable;
    $('tsCopy').onclick = function(){
      var link = location.href.split('#')[0];
      var done = function(){ toast('invite link copied'); closeTable(); };
      if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function(){ toast(link); });
      else toast(link);
    };
    $('veil').onclick = function(){ closeSetup(); closeTable(); };
    $('setCancel').onclick = closeSetup;
    $('raiseX').onclick = closeRaise;
    $('raiseGo').onclick = function(){
      var v = parseInt($('raiseRange').value, 10);
      closeRaise();
      Game.heroAct(state.currentBet === 0 ? 'bet' : 'raise', v);
    };
    $('setStart').onclick = function(){
      var q = prefs();
      q.name = cleanName($('setName').value) || 'You';
      var sbBtn = $('setStakes').querySelector('button.on');
      var seatsBtn = $('setSeats').querySelector('button.on');
      var diffBtn = $('setDiff').querySelector('button.on');
      var talkBtn = $('setTalk').querySelector('button.on');
      q.sb = parseInt(sbBtn.dataset.sb, 10);
      q.seats = parseInt(seatsBtn.dataset.seats, 10);
      q.diff = diffBtn.dataset.diff;
      q.talk = talkBtn.dataset.talk === '1';
      q.sound = state.sound;
      savePrefs(q);
      startTable(currentOpts());
    };
    Array.prototype.forEach.call(document.querySelectorAll('.seg'), function(box){
      box.onclick = function(e){
        var b = e.target.closest('button');
        if(!b) return;
        Array.prototype.forEach.call(box.querySelectorAll('button'), function(x){ x.classList.remove('on'); });
        b.classList.add('on');
        if(box.id === 'setStakes'){ /* keep the seat count honest with the stack */ }
      };
    });

    /* strip toggles the felt */
    $('strip').onclick = function(){
      card.classList.toggle('compact');
      $('chev').textContent = card.classList.contains('compact') ? '\u25B2' : '\u25BC';
      setTimeout(function(){ Scene.resize(); Scene.paint(); }, 30);
    };

    /* composer */
    var input = $('msg');
    function sendMsg(){
      var v = input.value.trim();
      if(!v) return;
      input.value = '';
      if(typeof Net !== 'undefined' && Net.online()) Net.chat(v); else Game.playerSays(v);
    }
    $('send').onclick = sendMsg;
    input.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); sendMsg(); }
    });
    input.addEventListener('focus', function(){
      setTimeout(function(){ thread.scrollTop = thread.scrollHeight; }, 250);
    });

    /* keyboard on mobile: keep the composer above it */
    if(window.visualViewport){
      window.visualViewport.addEventListener('resize', function(){
        document.documentElement.style.setProperty('--vvh', window.visualViewport.height + 'px');
        setTimeout(function(){ thread.scrollTop = thread.scrollHeight; }, 60);
      });
    }

    if(typeof Net !== 'undefined') Net.boot(); else home();
    window.__poker = {
      state: state, Game: Game, Scene: Scene, UI: UI,
      act: act, newHand: newHand, legalFor: legalFor, eval7: eval7, cmpHand: cmpHand,
      begin: function(o){ Game.begin(o); }, startTable: startTable,
      setSeats: function(arr){ state.seats.length && arr; }
    };
  }

  return {
    init: init, home: home, reset: reset, sys: sys, pill: pill, action: actline, chat: chat,
    netReset: netReset, netBar: netBar, esc: esc, idle: idle, startSheet: startSheet, closeStart: closeStart,
    startName: startName,
    say: say, typing: typing, street: street, showdown: showdown, uncontested: uncontested,
    award: award, handStart: handStart, stats: stats, heroTurn: heroTurn, clearHeroTurn: clearDock,
    clearDock: clearDock, setDock: setDock, quickReplies: quickReplies, setClock: setClock,
    offerRebuy: offerRebuy, toast: toast, updateHud: updateHud, startTable: startTable,
    status: status, getStats: function(){ return lastStats; }
  };
})();

/* The WordPress boot evaluates this whole file from a <script> injected after load, so
   readyState is already complete: init must wait for the rest of the file (net.js) to exist. */
if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ UI.init(); });
else setTimeout(function(){ UI.init(); }, 0);
