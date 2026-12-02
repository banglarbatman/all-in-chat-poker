/* ============================================================
   game — table orchestration, bot turns, chat, timers
   ============================================================ */
var Game = (function(){
  var running = false, token = 0, clockTimer = null;
  var stats = { hands: 0, won: 0, lost: 0, best: 0 };
  var HERO_CLOCK = 22000;
  var lastChat = 0;

  function T(){ return state; }

  function begin(opts){
    opts = opts || {};
    state.sb = opts.sb || 25;
    state.bb = opts.bb || 50;
    state.startStack = opts.stack || 2000;
    state.diff = opts.diff || 'sharp';
    state.talk = opts.talk !== false;
    seatTable(opts.name || 'You', opts.players || 4, state.startStack);
    stats = { hands: 0, won: 0, lost: 0, best: 0 };
    Scene.reset();
    Scene.paint();
    running = true;
    token++;
    var my = token;
    UI.reset(opts);
    UI.sys('Table open \u2014 ' + state.sb + '/' + state.bb + ' blinds, ' + state.seats.length + ' seats. You start with ' + fmtChips(state.startStack) + '.');
    setTimeout(function(){
      if(my !== token) return;
      var bag = CHAT_LINES.hello.slice();
      state.seats.forEach(function(s, i){
        if(i === 0 || !s.bot) return;
        if(rnd() > s.bot.talk * 0.8) return;
        if(!bag.length) bag = CHAT_LINES.hello.slice();
        var k = Math.floor(rnd() * bag.length);
        UI.chat(i, bag.splice(k, 1)[0]);
      });
      UI.quickReplies(['gl all', 'slow roll me', 'deal']);
    }, 650);
    setTimeout(function(){ if(my === token) nextHand(); }, 1600);
  }

  function stop(){
    running = false;
    token++;
    if(clockTimer) clearInterval(clockTimer);
    clockTimer = null;
  }

  function fmtChips(n){ return Scene.fmt(n); }

  /* ---------- hand lifecycle ---------- */
  function nextHand(){
    if(!running) return;
    var my = ++token;
    UI.clearDock();
    UI.setClock(0);
    if(clockTimer){ clearInterval(clockTimer); clockTimer = null; }

    /* hero is broke: offer the buy-back rather than ending the evening */
    var hero = state.seats[state.hero];
    if(hero.stack <= 0){
      UI.offerRebuy(function(){
        hero.stack = state.startStack;
        UI.sys('You buy back in for ' + fmtChips(state.startStack) + '.');
        nextHand();
      });
      return;
    }
    /* bots top up silently-ish */
    state.seats.forEach(function(s){
      if(!s.hero && s.stack < state.bb * 4){
        s.stack = state.startStack;
        if(state.talk) UI.chat(s.id, pickOne(['reloading', 'back in', 'one more bullet', 'top me up']));
      }
    });

    var started = newHand();
    if(!started){
      running = false;
      UI.sys('Everyone else is broke. Table closed \u2014 ' + statsLine(), 'warn');
      UI.setDock('idle');
      return;
    }
    stats.hands++;
    UI.handStart(state.handNo);
    Scene.reset();
    Scene.paint();
    UI.status('hand #' + state.handNo + ' \u00b7 ' + state.sb + '/' + state.bb);
    UI.updateHud();
    UI.pill('Hand #' + state.handNo + ' \u00b7 ' + state.seats[state.sbSeat].name + ' sb ' + state.sb +
            ' \u00b7 ' + state.seats[state.bbSeat].name + ' bb ' + state.bb +
            (state.button === state.hero ? ' \u00b7 your button' : ''));
    if(state.talk && rnd() < 0.5){
      var talker = state.seats[state.button];
      if(talker && talker.bot) UI.chat(state.button, pickOne(['cards in the air', 'here we go', 'button special']));
    }
    setTimeout(function(){ if(my === token) turn(); }, 700);
  }

  function turn(){
    if(!running || state.phase !== 'hand') return;
    var i = state.toAct;
    if(i < 0){ return; }
    Scene.paint();
    UI.updateHud();
    if(i === state.hero){ UI.status('your turn'); heroTurn(); }
    else { UI.status(state.seats[i].name + ' to act'); botTurn(i); }
  }

  function heroTurn(){
    var lg = legalFor(state.hero);
    UI.heroTurn(lg, HERO_CLOCK);
    startClock(HERO_CLOCK, function(){
      /* deterministic timeout: check when it is free, otherwise fold */
      if(lg.canCheck) heroAct('check', 0, true);
      else heroAct('fold', 0, true);
    });
  }

  function heroAct(type, amount, auto){
    if(state.phase !== 'hand' || state.toAct !== state.hero) return;
    stopClock();
    UI.clearHeroTurn();
    if(auto) UI.sys('Clock ran out \u2014 ' + (type === 'check' ? 'checked' : 'folded') + ' for you.', 'warn');
    var out;
    try { out = act(state.hero, type, amount); }
    catch(e){ UI.sys('That move is not legal: ' + e.message, 'warn'); heroTurn(); return; }
    handle(out);
  }

  function botTurn(i){
    var my = token;
    var seat = state.seats[i];
    var delay = 480 + Math.floor(rnd() * 900);
    /* a hand that takes a while reads as thought, not lag */
    var typing = null;
    if(state.talk && seat.bot && rnd() < 0.30) typing = UI.typing(i);
    startClock(0, null);
    setTimeout(function(){
      if(my !== token || state.phase !== 'hand' || state.toAct !== i) { if(typing) typing.remove(); return; }
      if(typing) typing.remove();
      var d = botDecide(i);
      var out;
      try { out = act(i, d.type, d.amount); }
      catch(e){
        /* never leave the table stuck: fall back to the cheapest legal move */
        var lg = legalFor(i);
        out = act(i, lg.canCheck ? 'check' : 'fold');
      }
      handle(out);
    }, delay);
  }

  function handle(ev){
    var my = token;
    var chatJob = null;
    for(var k = 0; k < ev.length; k++){
      var e = ev[k];
      if(e.t === 'act'){
        UI.action(e.seat, e.kind, e.amount, e.allin);
        if(state.talk) chatJob = maybeTableTalk(e);
      } else if(e.t === 'street'){
        UI.street(e.name, e.cards);
        Scene.markBoard();
        Scene.paint();
      } else if(e.t === 'showdown'){
        UI.showdown(e);
      } else if(e.t === 'uncontested'){
        UI.uncontested(e);
      } else if(e.t === 'end'){
        UI.award(e.awards, state.result && state.result.detail);
        trackResult(e.awards);
        Scene.setWinners(Object.keys(e.awards).map(Number));
        Scene.paint();
        if(Snd && state.sound){
          var won = (e.awards[state.hero] || 0) > 0;
          won ? Snd.win() : (state.seats[state.hero].folded ? null : Snd.lose());
        }
      }
    }
    if(state.phase !== 'hand'){
      UI.clearDock();
      stopClock();
      Scene.paint();
      setTimeout(function(){
        if(my !== token) return;
        if(chatJob) chatJob();
        setTimeout(function(){ if(my === token) nextHand(); }, 1900);
      }, 400);
      return;
    }
    Scene.paint();
    /* the felt already shows the new seat; keep the header honest in the same tick */
    if(state.toAct >= 0) UI.status(state.toAct === state.hero ? 'your turn' : state.seats[state.toAct].name + ' to act');
    setTimeout(function(){ if(my === token) turn(); }, 260);
  }

  function trackResult(awards){
    var won = 0, who = -1, top = 0;
    for(var k in awards){
      if(Number(k) === state.hero) won = awards[k];
      if(awards[k] > top){ top = awards[k]; who = Number(k); }
    }
    if(won > 0){ stats.won++; stats.best = Math.max(stats.best, won); }
    else stats.lost++;
    UI.stats(stats);
    if(who >= 0) UI.status(state.seats[who].name + ' wins ' + fmtChips(top));
  }

  function statsLine(){
    return stats.hands + ' hands \u00b7 ' + stats.won + ' won \u00b7 ' + stats.lost + ' lost' +
      (stats.best ? ' \u00b7 best pot ' + fmtChips(stats.best) : '');
  }

  /* ---------- table talk ---------- */
  function maybeTableTalk(e){
    var seat = state.seats[e.seat];
    if(!seat || !seat.bot) return null;
    var odds = seat.bot.talk;
    if(rnd() > odds * 0.55) return null;
    if(Date.now() - lastChat < 2500) return null;
    lastChat = Date.now();
    var my = token;
    return function(){
      if(my !== token || !state.talk) return;
      var line;
      if(e.kind === 'fold') line = pickOne(CHAT_LINES.fold);
      else if(e.kind === 'raise' || e.kind === 'bet') line = pickOne(CHAT_LINES.raise);
      else if(e.kind === 'allin') line = pickOne(['all in, your call', 'shoving', 'no more decisions for me']);
      else line = pickOne(['call', 'ok', 'let\u2019s see it', 'fine']);
      UI.chat(e.seat, line);
    };
  }

  function tableTalk(kind, seat){
    if(!state.talk || !running) return;
    var s = seat == null ? state.seats[state.button] : state.seats[seat];
    if(!s || !s.bot) return;
    if(rnd() > s.bot.talk) return;
    UI.chat(s.id, kind === 'big' ? pickOne(CHAT_LINES.bigPot) : pickOne(CHAT_LINES[kind] || CHAT_LINES.reply));
  }

  /* ---------- chat from the player ---------- */
  function playerSays(text){
    text = String(text || '').trim().slice(0, 160);
    if(!text) return;
    UI.say(text);
    if(!state.talk) return;
    var lower = text.toLowerCase();
    var replies = [];
    var bots = state.seats.filter(function(s){ return s.bot; });
    if(/bluff|lie|cheat/.test(lower)) replies = ['bluff? me? never', 'I only lie with cards', 'prove it'];
    else if(/fold|tight|nit/.test(lower)) replies = ['fold is a strategy', 'I have places to be', 'tight is right'];
    else if(/raise|bet|all ?in/.test(lower)) replies = ['make me', 'I can raise too', 'bold words'];
    else if(/hi|hello|hey|sup/.test(lower)) replies = ['hey', 'welcome', 'gl'];
    else if(/\?$/.test(lower)) replies = ['maybe', 'wouldn\u2019t you like to know', 'ask the river'];
    else replies = CHAT_LINES.reply;
    if(!replies.length) return;
    var my = token;
    var who = bots[Math.floor(rnd() * bots.length)];
    setTimeout(function(){
      if(my !== token) return;
      UI.chat(who.id, pickOne(replies));
    }, 700 + Math.floor(rnd() * 1400));
  }

  /* ---------- clock ---------- */
  function startClock(ms, onEnd){
    stopClock();
    if(!ms || !onEnd){ UI.setClock(0); return; }
    var end = Date.now() + ms;
    clockTimer = setInterval(function(){
      var left = end - Date.now();
      UI.setClock(left / ms);
      if(left <= 0){ stopClock(); onEnd(); }
    }, 100);
  }
  function stopClock(){ if(clockTimer) clearInterval(clockTimer); clockTimer = null; UI.setClock(0); }

  return {
    begin: begin, stop: stop, nextHand: nextHand, heroAct: heroAct, playerSays: playerSays,
    stats: function(){ return stats; }, tableTalk: tableTalk, startClock: startClock, stopClock: stopClock
  };
})();
