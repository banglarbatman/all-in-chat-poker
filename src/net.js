/* ============================================================
   net — the live table. WebSocket transport, server-authoritative.
   Offline play keeps working: if the socket never opens, nothing here runs.
   ============================================================ */
var Net = (function(){
  var WS = null, conn = 'off', room = null, me = { name:'', seat:-1, watching:false }, attached = false;
  var gateUntil = 0, gateTimer = null, gateAnnounced = false;
  var url = '', tries = 0, myToken = '', hb = null, lastState = null, deadline = 0;
  var up = false;                 /* browser online + socket open */

  function detectUrl(){
    var q = /[?&]ws=([^&]+)/.exec(location.search);
    if(q) return decodeURIComponent(q[1]);
    if(window.POKER_WS) return window.POKER_WS;
    var h = location.hostname;
    if(/^(localhost|127\.0\.0\.1)$/.test(h)) return 'ws://127.0.0.1:8793/pokerws';
    return 'wss://staging.banglarbatman.com/pokerws';
  }
  function token(){
    try{
      var t = localStorage.getItem('allin.token');
      if(!t){ t = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('allin.token', t); }
      return t;
    }catch(e){ return 'guest' + Math.floor(Math.random() * 1e6); }
  }
  function send(o){ if(WS && WS.readyState === 1){ try { WS.send(JSON.stringify(o)); } catch(e){} } }

  /* ---------- lobby ---------- */
  function showLobby(err){
    var th = document.getElementById('thread');
    if(!th) return;
    var o = UI.opts ? UI.opts() : { name:'You' };
    var name = (o && o.name) || 'You';
    var html = '<div class="welcome">' +
      '<div class="suits"><i>\u2660</i><i>\u2665</i><i>\u2666</i><i>\u2663</i></div>' +
      '<h1>All In</h1>' +
      '<p>Six seats, no-limit hold\u2019em, chat the whole way. Bots hold every empty seat; people take them.</p>' +
      (err ? '<p class="sys warn">' + err + '</p>' : '') +
      '<div class="grp"><label>Your table name</label>' +
      '<input class="namein" id="netName" maxlength="16" value="' + UI.esc(name) + '"></div>' +
      '<div class="row segrow"><button class="btn ghost seg on" id="mBots">Play bots</button>' +
      '<button class="btn ghost seg" id="mPeople">Play with people</button></div>' +
      '<button class="btn go wide big" id="netGo">Start game</button>' +
      '<button class="btn ghost wide" id="netWatch">Just watch</button>' +
      (err ? '<button class="btn ghost wide" id="netOffline">Play offline against the bots</button>' : '') +
      '<p class="fine">Dummy chips, no real money. 10 seconds a turn, then it plays for you \u2014 multiplayer opens a 40 second window to join.</p>' +
      '</div>';
    th.innerHTML = html;
    th.scrollTop = 0;
    var getName = function(){
      var v = (document.getElementById('netName') || {}).value || 'You';
      try { localStorage.setItem('allin.name', v); } catch(e){}
      return v.trim().slice(0, 16) || 'You';
    };
    var mode = 'solo';
    var bots = document.getElementById('mBots'), ppl = document.getElementById('mPeople');
    var pick = function(m){
      mode = m;
      bots.classList.toggle('on', m === 'solo');
      ppl.classList.toggle('on', m === 'public');
      document.getElementById('netGo').textContent = m === 'solo' ? 'Start game' : 'Start multiplayer';
    };
    bots.onclick = function(){ pick('solo'); };
    ppl.onclick = function(){ pick('public'); };
    document.getElementById('netGo').onclick = function(){ join(mode, getName()); };
    document.getElementById('netWatch').onclick = function(){ watch(getName()); };
    var off = document.getElementById('netOffline');
    if(off) off.onclick = function(){ UI.home(); };
  }

  function connect(cb){
    if(WS && (WS.readyState === 0 || WS.readyState === 1)) return cb && cb();
    conn = 'connecting';
    try { WS = new WebSocket(url); } catch(e){ conn = 'off'; return; }
    WS.onopen = function(){
      conn = 'on'; tries = 0;
      send({ t:'ping' });
      if(hb) clearInterval(hb);
      hb = setInterval(function(){ send({ t:'ping' }); }, 25000);
      if(cb) cb();
    };
    WS.onclose = function(ev){
      conn = 'off'; up = false;
      if(hb) clearInterval(hb);
      if(ev && ev.code === 4001){
        me.seat = -1; me.watching = false; attached = false;
        showLobby('Your seat is open in another window, so this one is watching.');
        return;
      }
      if(me.seat >= 0 || me.watching) retry();
    };
    WS.onerror = function(){};
    WS.onmessage = function(ev){
      var m; try { m = JSON.parse(ev.data); } catch(e){ return; }
      handle(m);
    };
  }
  function retry(){
    tries++;
    var wait = Math.min(8000, 600 * Math.pow(1.6, tries));
    setTimeout(function(){
      if(conn === 'off') connect(function(){
        if(me.watching) send({ t:'watch', name: me.name });
        else if(me.seat >= 0) send({ t:'join', name: me.name, token: myToken, mode: room && room.private ? 'solo' : 'public' });
      });
    }, wait);
  }

  function join(mode, name){
    me.name = name; myToken = token();
    connect(function(){
      send({ t:'join', name:name, token:myToken, mode:mode });
    });
    setTimeout(function(){
      if(conn !== 'on') showLobby('The live table did not answer. You can still play the bots offline.');
    }, 5000);
  }
  function watch(name){
    me.name = name;
    connect(function(){ send({ t:'watch', name:name }); });
  }

  /* ---------- server messages ---------- */
  function handle(m){
    if(m.t === 'joined'){
      var first = !attached || (room && room.id !== m.room.id);
      room = m.room; me.seat = m.you.seat; me.watching = !!m.you.watching;
      up = true; attached = true;
      if(first){
        UI.netReset(room, me);
        (m.chat || []).forEach(renderChat);
      } else if(m.you.seat >= 0){
        UI.sys('you are in seat ' + (m.you.seat + 1));
      }
      if(m.state) apply(m.state, m.you.seat, null);
      if(m.state && m.state.phase === 'hand' && m.state.handNo){
        UI.pill('Hand #' + m.state.handNo + ' \u00b7 ' + m.state.seats[m.state.button].name + ' on the button');
      }
      UI.status(me.seat >= 0 ? 'seated' : 'watching');
      if(me.seat >= 0) requestState();
      else UI.quickReplies(['waiting for a seat', 'nice table']);
      return;
    }
    if(m.t === 'state'){ lastState = m; apply(m.st, m.you ? m.you.seat : me.seat, m.legal); return; }
    if(m.t === 'gate'){ startGate(m.until); return; }
    if(m.t === 'chat'){ renderChat(m.m); return; }
    if(m.t === 'sys'){ UI.sys(m.text); return; }
    if(m.t === 'queued'){
      UI.status('waiting for a seat');
      UI.toast('a seat opens when this hand ends');
      var ch = document.getElementById('chips');
      if(ch) ch.innerHTML = '<button class="chip" disabled>waiting for a seat…</button>';
      return;
    }
    if(m.t === 'err'){
      if(/slow down/i.test(m.msg)) { UI.toast('steady on'); return; }
      UI.toast(m.msg || 'could not do that'); return;
    }
    if(m.t === 'ev'){ events(m.ev || []); return; }
  }

  function requestState(){ send({ t:'state' }); }

  function renderChat(c){
    if(!c) return;
    if(c.kind === 'sys'){ UI.sys(c.text); return; }
    if(c.kind === 'human' && c.name === me.name && c.seat === me.seat){ return; } /* already shown locally */
    UI.chat(c.seat, c.text, { name: c.name, kind: c.kind, seat: c.seat });
  }

  /* ---------- applying table state ---------- */
  function apply(st, mySeat, legal){
    if(!st) return;
    var S = state;
    if(!S) return;
    S.net = true;
    S.phase = st.phase; S.street = st.street; S.board = st.board.slice();
    S.pot = st.pot; S.handNo = st.handNo; S.button = st.button;
    S.toAct = st.toAct; S.currentBet = st.currentBet; S.minRaise = st.minRaise;
    S.hero = mySeat;
    S.seats = st.seats.map(function(x){
      var mine = x.i === mySeat;
      var cards = mine && lastState && lastState.you && lastState.you.hole ? lastState.you.hole : [];
      var face = S.showdown && S.showdown[x.i] ? S.showdown[x.i] : [];
      return {
        id:x.i, name:x.name, stack:x.stack, folded:x.folded, allin:x.allin,
        committed:x.committed, invested:x.committed, inHand:x.inHand, lastAction:x.lastAction,
        hole: (cards && cards.length ? cards : (face.length ? face : (x.inHand ? [-1,-1] : []))),
        av: x.kind === 'bot' ? (x.av || '') : (x.name || '?').slice(0,1).toUpperCase(),
        kind: x.kind, connected: x.connected, isBot: x.kind === 'bot'
      };
    });
    if(st.phase !== 'hand') S.showdown = null;
    if(st.gate && st.gate > Date.now()) startGate(st.gate); else if(gateUntil) clearGate();

    Scene.paint();
    UI.updateHud();
    var line = mineTurn(st, mySeat) ? 'your turn'
      : (st.phase === 'hand' && st.toAct >= 0 ? (st.seats[st.toAct].name + ' to act')
      : (st.room ? (st.room.private ? 'private table' : st.room.name) + ' \u00b7 ' + st.room.humans + '/' + st.room.maxSeats + ' at the table' : ''));
    if(line && !gateUntil) UI.status(line);
    UI.netBar(st, mySeat);

    if(st.phase === 'hand' && mineTurn(st, mySeat) && legal){
      deadline = st.deadline || 0;
      UI.heroTurn(legal, deadline ? Math.max(0, deadline - Date.now()) : 22000);
      Game.startClock(deadline ? Math.max(200, deadline - Date.now()) : 0, function(){});
    } else {
      UI.clearDock();
      Game.stopClock();
    }
  }
  function clearGate(){
    if(gateTimer){ clearInterval(gateTimer); gateTimer = null; }
    gateUntil = 0; gateAnnounced = false;
  }
  function renderGate(){
    if(!gateUntil) return;
    var left = Math.max(0, Math.ceil((gateUntil - Date.now()) / 1000));
    if(left <= 0){ clearGate(); UI.status('dealing\u2026'); return; }
    UI.status('cards in ' + left + 's \u00b7 invite someone, or deal now');
    var ch = document.getElementById('chips');
    if(!ch) return;
    ch.innerHTML = '';
    var a = document.createElement('button');
    a.className = 'chip go'; a.textContent = 'Invite \u2192';
    a.onclick = function(){
      var link = location.href.split('#')[0];
      if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(function(){ UI.toast('link copied'); }, function(){ UI.toast(link); });
      else UI.toast(link);
    };
    var b = document.createElement('button');
    b.className = 'chip'; b.textContent = 'Deal now';
    b.onclick = function(){ clearGate(); send({ t:'now' }); };
    ch.appendChild(a); ch.appendChild(b);
  }
  function startGate(until){
    gateUntil = until || 0;
    if(!gateUntil){ clearGate(); return; }
    if(!gateAnnounced){
      gateAnnounced = true;
      UI.sys('Seats are open for 40 seconds \u2014 tap Invite to bring someone in, or Deal now.');
    }
    if(!gateTimer) gateTimer = setInterval(renderGate, 500);
    renderGate();
  }

  function mineTurn(st, mySeat){ return st.phase === 'hand' && mySeat >= 0 && st.toAct === mySeat; }

  /* ---------- engine events ---------- */
  function events(ev){
    var S = state;
    for(var i = 0; i < ev.length; i++){
      var e = ev[i];
      if(e.t === 'start'){
        S.showdown = null;
        UI.pill('Hand #' + e.handNo + ' \u00b7 ' + S.seats[e.sb].name + ' sb ' + fmtn(S.sb) + ' \u00b7 ' + S.seats[e.bb].name + ' bb ' + fmtn(S.bb));
      } else if(e.t === 'act'){
        UI.action(e.seat, e.kind, e.amount, e.allin);
      } else if(e.t === 'street'){
        UI.street(e.name, e.cards); Scene.markBoard(); Scene.paint();
      } else if(e.t === 'showdown'){
        S.showdown = {};
        (e.hands || []).forEach(function(h){ if(h.cards) S.showdown[h.seat] = h.cards; });
        Scene.paint();
        UI.showdown(e);
      } else if(e.t === 'uncontested'){
        UI.uncontested(e);
      } else if(e.t === 'end'){
        UI.award(e.awards || {});
        Scene.setWinners(Object.keys(e.awards || {}).map(Number));
        Scene.paint();
        UI.clearDock();
        Game.stopClock();
      }
    }
  }
  function fmtn(n){ return Scene.fmt(n); }

  /* ---------- actions ---------- */
  function act(kind, amount){
    if(!up || me.seat < 0) return false;
    send({ t:'act', kind:kind, amount:amount || 0 });
    UI.clearDock();
    Game.stopClock();
    return true;
  }
  function chat(text){
    var t = String(text || '').slice(0, 240);
    if(!t) return;
    UI.say(t);
    send({ t:'chat', text:t });
  }
  function sit(name){
    me.name = name || me.name;
    send({ t:'sit', name: me.name });
  }
  function stand(){
    me.seat = -1;
    send({ t:'stand' });
  }
  function online(){ return conn === 'on' && up; }
  function seated(){ return me.seat >= 0; }

  return {
    boot: function(){ url = detectUrl(); showLobby(); },
    lobby: showLobby, join: join, watch: watch, apply: apply,
    act: act, chat: chat, sit: sit, stand: stand,
    online: online, seated: seated,
    me: function(){ return me; }, room: function(){ return room; },
    connection: function(){ return conn; }
  };
})();

/* the WordPress boot wraps this file in a Function, so publish it on window too */
window.Net = Net;
