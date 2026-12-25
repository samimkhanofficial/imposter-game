'use strict';
/*
 * ইম্পোস্টার কে? — সার্ভার
 * কোনো বাইরের প্যাকেজ লাগে না (শুধু Node.js)। চালাতে: node server.js
 *
 * কাজ: HTTP (index.html সার্ভ করা) + WebSocket (গেম লজিক, রুম, ম্যাচমেকিং, ভোটিং,
 * আর ভয়েসের জন্য WebRTC সিগন্যালিং রিলে)।
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const MIN_PLAYERS = 3;   // কমপক্ষে ৩ জন লাগবে
const MAX_PLAYERS = 10;  // সর্বোচ্চ ১০ জন
const sec = (name, def) => Math.round((Number(process.env[name]) || def) * 1000);
// সময় বদলাতে চাইলে এনভায়রনমেন্ট ভ্যারিয়েবল দিন (সেকেন্ডে)
const DUR = {
  reveal: sec('REVEAL_SECONDS', 10),
  explain: sec('EXPLAIN_SECONDS', 60),
  chat: sec('CHAT_SECONDS', 180),
  start: sec('START_DELAY_SECONDS', 10),
  vote: sec('VOTE_SECONDS', 30),
};
const MODES = ['both', 'text', 'voice'];

/* ------------------------------------------------------------------ */
/* শব্দ জোড়া: [এক রকম, কাছাকাছি কিন্তু আলাদা]। কোন দিকটা ইম্পোস্টার পাবে তা র‍্যান্ডম। */
const WORDS = [
  ['চা', 'কফি'], ['ইলিশ মাছ', 'রুই মাছ'], ['বিরিয়ানি', 'তেহারি'], ['ক্রিকেট', 'ফুটবল'],
  ['রিকশা', 'সিএনজি'], ['বাস', 'ট্রেন'], ['আম', 'কাঁঠাল'], ['বিড়াল', 'কুকুর'],
  ['বাঘ', 'সিংহ'], ['কাক', 'কবুতর'], ['হাতি', 'গণ্ডার'], ['ঢাকা', 'চট্টগ্রাম'],
  ['পদ্মা সেতু', 'যমুনা সেতু'], ['কক্সবাজার', 'সেন্ট মার্টিন'], ['সুন্দরবন', 'লাউয়াছড়া'],
  ['বই', 'খাতা'], ['কলম', 'পেন্সিল'], ['ফেসবুক', 'ইউটিউব'], ['মোবাইল', 'ল্যাপটপ'],
  ['টিভি', 'রেডিও'], ['ফ্যান', 'এসি'], ['ছাতা', 'রেইনকোট'], ['শার্ট', 'পাঞ্জাবি'],
  ['শাড়ি', 'লুঙ্গি'], ['জুতা', 'স্যান্ডেল'], ['চাঁদ', 'সূর্য'], ['বৃষ্টি', 'বন্যা'],
  ['নদী', 'পুকুর'], ['পিঠা', 'মিষ্টি'], ['রসগোল্লা', 'গুলাব জামুন'], ['সিঙ্গারা', 'সমুচা'],
  ['ফুচকা', 'চটপটি'], ['পরোটা', 'রুটি'], ['দুধ', 'দই'], ['কলা', 'পেঁপে'],
  ['আপেল', 'পেয়ারা'], ['লিচু', 'আঙুর'], ['গোলাপ', 'শাপলা'], ['স্কুল', 'কলেজ'],
  ['ডাক্তার', 'নার্স'], ['শিক্ষক', 'ছাত্র'], ['পুলিশ', 'আনসার'], ['হোটেল', 'রেস্তোরাঁ'],
  ['বিমান', 'হেলিকপ্টার'], ['নৌকা', 'লঞ্চ'], ['সাইকেল', 'মোটরসাইকেল'], ['ঘড়ি', 'ক্যালেন্ডার'],
  ['আয়না', 'জানালা'], ['চেয়ার', 'টেবিল'], ['বিছানা', 'সোফা'], ['গিটার', 'বাঁশি'],
  ['সিনেমা', 'নাটক'], ['ডিম', 'মুরগি'], ['ভাত', 'খিচুড়ি'], ['মোমবাতি', 'টর্চলাইট'],
];

const COLORS = [
  { name: 'লাল', hex: '#ef4444' },
  { name: 'নীল', hex: '#3b82f6' },
  { name: 'সবুজ', hex: '#22c55e' },
  { name: 'হলুদ', hex: '#eab308' },
  { name: 'কমলা', hex: '#f97316' },
  { name: 'বেগুনি', hex: '#a855f7' },
  { name: 'গোলাপি', hex: '#ec4899' },
  { name: 'আকাশি', hex: '#06b6d4' },
  { name: 'বাদামি', hex: '#a16207' },
  { name: 'ধূসর', hex: '#94a3b8' },
];
const ANIMALS = ['বাঘ', 'পাখি', 'মাছ', 'হাতি', 'খরগোশ', 'ময়ূর', 'প্যাঁচা', 'কচ্ছপ', 'হরিণ', 'ভালুক', 'তোতা', 'শিয়াল'];

/* ------------------------------------------------------------------ */
const rnd = (n) => crypto.randomInt(n);
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const clean = (s, max) =>
  String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const clients = new Map();    // pid -> client (শুধু যাদের সকেট খোলা)
const rooms = new Map();      // code -> room
const playerRoom = new Map(); // pid -> code

/* ---------------------------- WebSocket ---------------------------- */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 16 * 1024;

function frame(op, payload) {
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x80 | op, len]);
  else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | op; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | op; header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function send(client, obj) {
  if (!client || !client.socket || client.socket.destroyed) return;
  try { client.socket.write(frame(0x1, Buffer.from(JSON.stringify(obj)))); } catch (e) { /* ignore */ }
}

function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const u = new URL(req.url, 'http://x');
  const pid = u.searchParams.get('pid') || '';
  if (!key || u.pathname !== '/ws' || !/^[a-z0-9]{16,40}$/.test(pid)) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    return socket.destroy();
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  socket.setTimeout(0);

  // একই pid দিয়ে পুরনো সকেট থাকলে সেটা বন্ধ করে নতুনটা বসাই (রিফ্রেশ/রিকানেক্ট)
  const old = clients.get(pid);
  const client = { pid, socket, lastSeen: Date.now(), tokens: 20, tokenTs: Date.now(), closed: false };
  if (old) { old.superseded = true; try { old.socket.destroy(); } catch (e) { /* ignore */ } }
  clients.set(pid, client);

  let buf = Buffer.alloc(0);
  let frag = [];
  let fragOp = 0;
  let fragLen = 0;

  socket.on('data', (d) => {
    client.lastSeen = Date.now();
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) break;
      const b0 = buf[0], b1 = buf[1];
      const fin = !!(b0 & 0x80), op = b0 & 0x0f, masked = !!(b1 & 0x80);
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (buf.length < 10) break;
        if (buf.readUInt32BE(2) !== 0) return socket.destroy();
        len = buf.readUInt32BE(6); off = 10;
      }
      if (len > MAX_PAYLOAD) return socket.destroy();
      let mask = null;
      if (masked) { if (buf.length < off + 4) break; mask = buf.slice(off, off + 4); off += 4; }
      if (buf.length < off + len) break;
      let payload = Buffer.from(buf.slice(off, off + len));
      buf = buf.slice(off + len);
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];

      if (op === 0x8) { try { socket.write(frame(0x8, Buffer.alloc(0))); } catch (e) { /* ignore */ } return socket.end(); }
      if (op === 0x9) { try { socket.write(frame(0xA, payload)); } catch (e) { /* ignore */ } continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2) { frag = [payload]; fragOp = op; fragLen = payload.length; }
      else if (op === 0x0) {
        frag.push(payload); fragLen += payload.length;
        if (fragLen > MAX_PAYLOAD) return socket.destroy();
      } else continue;
      if (fin) {
        const full = Buffer.concat(frag); frag = [];
        if (fragOp === 0x1) {
          let msg = null;
          try { msg = JSON.parse(full.toString('utf8')); } catch (e) { /* ignore */ }
          if (msg && typeof msg === 'object' && typeof msg.t === 'string') {
            try { onMessage(client, msg); } catch (e) { console.error('handler error', e); }
          }
        }
      }
    }
  });
  const done = () => onClose(client);
  socket.on('close', done);
  socket.on('error', done);

  onConnect(client);
}

/* ------------------------------ রুম -------------------------------- */
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += A[rnd(A.length)];
    if (!rooms.has(c)) return c;
  }
}

function createRoom(mode, isPrivate) {
  const room = {
    code: newCode(), mode, isPrivate, phase: 'waiting', players: [],
    imposterId: null, wordCrew: null, wordImp: null, order: [], turn: -1,
    phaseEnds: 0, timer: null, next: null, explanations: [], chat: [], votes: {}, result: null,
    emptySince: 0, createdAt: Date.now(), startVotes: {}, ready: {}, countdown: false,
  };
  rooms.set(room.code, room);
  return room;
}

function addPlayer(room, pid) {
  const used = new Set(room.players.map((p) => p.colorIdx));
  let ci = 0;
  while (used.has(ci)) ci++;
  const p = {
    id: crypto.randomBytes(4).toString('hex'), // সবার সামনে দেখানো আইডি
    pid,                                        // গোপন টোকেন (কখনো অন্যকে পাঠানো হয় না)
    colorIdx: ci, color: COLORS[ci].hex,
    name: COLORS[ci].name + ' ' + ANIMALS[rnd(ANIMALS.length)],
    connected: !!clients.get(pid), left: false, dropTimer: null,
  };
  room.players.push(p);
  playerRoom.set(pid, room.code);
  return p;
}

const pub = (p) => ({ id: p.id, name: p.name, color: p.color, connected: p.connected && !p.left, left: p.left });
const activePlayers = (room) => room.players.filter((p) => p.connected && !p.left);
const countIn = (room, map) => activePlayers(room).filter((p) => map[p.id]).length;

function stateFor(room, pid) {
  const me = room.players.find((p) => p.pid === pid);
  if (!me) return null;
  const s = {
    t: 'state', code: room.code, mode: room.mode, isPrivate: room.isPrivate, phase: room.phase,
    phaseEnds: room.phaseEnds, serverNow: Date.now(), min: MIN_PLAYERS, max: MAX_PLAYERS, me: me.id,
    players: room.players.map(pub), explanations: room.explanations, chat: room.chat,
    turn: room.turn, order: room.order,
    speaker: room.phase === 'explain' ? room.order[room.turn] : null,
    votedCount: Object.keys(room.votes).length, myVote: room.votes[me.id] || null,
    dur: { explain: DUR.explain, chat: DUR.chat, vote: DUR.vote },
    countdown: room.countdown, startVotes: countIn(room, room.startVotes), myStartVote: !!room.startVotes[me.id],
    activeCount: activePlayers(room).length,
    readyCount: countIn(room, room.ready), myReady: !!room.ready[me.id],
  };
  if (room.phase !== 'waiting') s.word = me.id === room.imposterId ? room.wordImp : room.wordCrew;
  if (room.phase === 'result') s.result = room.result;
  return s;
}

function broadcast(room) {
  for (const p of room.players) {
    if (p.left || !p.connected) continue;
    send(clients.get(p.pid), stateFor(room, p.pid));
  }
}

function setPhase(room, phase, dur, next) {
  clearTimeout(room.timer);
  room.phase = phase;
  room.next = next || null;
  room.phaseEnds = dur ? Date.now() + dur : 0;
  room.timer = dur ? setTimeout(() => advance(room), dur) : null;
  broadcast(room);
}
function advance(room) {
  clearTimeout(room.timer);
  room.timer = null;
  const n = room.next;
  room.next = null;
  if (n) n();
}
function shortenPhase(room, msLeft) {
  if (!room.next || !room.phaseEnds) return;
  if (room.phaseEnds - Date.now() <= msLeft) return;
  clearTimeout(room.timer);
  room.phaseEnds = Date.now() + msLeft;
  room.timer = setTimeout(() => advance(room), msLeft);
  broadcast(room);
}

function startGame(room) {
  const pair = WORDS[rnd(WORDS.length)];
  const swap = rnd(2) === 1;
  room.wordCrew = swap ? pair[1] : pair[0];
  room.wordImp = swap ? pair[0] : pair[1];
  // যারা অফলাইন, তাদের বাদ দিয়ে শুরু
  room.players.filter((p) => !p.connected).forEach((p) => { clearTimeout(p.dropTimer); if (playerRoom.get(p.pid) === room.code) playerRoom.delete(p.pid); });
  room.players = room.players.filter((p) => p.connected && !p.left);
  room.imposterId = room.players[rnd(room.players.length)].id;
  room.order = shuffle(room.players.map((p) => p.id));
  room.explanations = []; room.chat = []; room.votes = {}; room.turn = -1; room.result = null;
  room.countdown = false; room.startVotes = {}; room.ready = {};
  setPhase(room, 'reveal', DUR.reveal, () => startTurn(room, 0));
}

function startTurn(room, idx) {
  if (room.phase === 'result') return;
  while (idx < room.order.length) {
    const p = room.players.find((x) => x.id === room.order[idx]);
    if (p && !p.left && p.connected) break;
    idx++;
  }
  if (idx >= room.order.length) return startChat(room);
  room.turn = idx;
  const i = idx;
  setPhase(room, 'explain', DUR.explain, () => startTurn(room, i + 1));
}
function startChat(room) {
  room.turn = room.order.length;
  room.ready = {};
  setPhase(room, 'chat', DUR.chat, () => startVote(room));
}
function maybeFinishChat(room) {
  if (room.phase !== 'chat') return;
  const a = activePlayers(room);
  if (a.length && a.every((p) => room.ready[p.id])) advance(room);
}
function startVote(room) {
  room.votes = {};
  setPhase(room, 'vote', DUR.vote, () => finish(room, 'time'));
}

function finish(room, reason) {
  const counts = {};
  room.players.forEach((p) => { counts[p.id] = 0; });
  Object.values(room.votes).forEach((t) => { if (t in counts) counts[t]++; });
  const max = Math.max(0, ...Object.values(counts));
  const top = max > 0 ? Object.keys(counts).filter((id) => counts[id] === max) : [];
  let winner;
  if (reason === 'abort') winner = null;
  else if (reason === 'imposter-left') winner = 'crew';
  else winner = top.length === 1 && top[0] === room.imposterId ? 'crew' : 'imposter';
  room.result = {
    imposterId: room.imposterId, wordCrew: room.wordCrew, wordImp: room.wordImp,
    counts, votes: Object.assign({}, room.votes), top, winner, reason,
  };
  setPhase(room, 'result', 0, null);
}

function maybeFinishVote(room) {
  if (room.phase !== 'vote') return;
  const eligible = room.players.filter((p) => p.connected && !p.left);
  if (eligible.length && eligible.every((p) => room.votes[p.id])) advance(room);
}

function destroyRoom(room) {
  clearTimeout(room.timer);
  room.players.forEach((p) => {
    clearTimeout(p.dropTimer);
    if (playerRoom.get(p.pid) === room.code) playerRoom.delete(p.pid);
  });
  rooms.delete(room.code);
}

function leaveRoom(pid) {
  const code = playerRoom.get(pid);
  const room = code && rooms.get(code);
  playerRoom.delete(pid);
  if (!room) return;
  const p = room.players.find((x) => x.pid === pid);
  if (!p || p.left) return;
  clearTimeout(p.dropTimer);
  p.left = true;
  if (room.phase === 'waiting') {
    room.players = room.players.filter((x) => x !== p);
    delete room.startVotes[p.id];
    if (!room.players.length) return destroyRoom(room);
    checkStart(room);
    return broadcast(room);
  }
  if (room.phase !== 'result') {
    const imp = room.players.find((x) => x.id === room.imposterId);
    const active = room.players.filter((x) => !x.left);
    if (imp.left) return finish(room, 'imposter-left');
    if (active.length < 3) return finish(room, 'abort');
    if (room.phase === 'explain' && room.order[room.turn] === p.id) { broadcast(room); return advance(room); }
    maybeFinishVote(room);
    maybeFinishChat(room);
    if (room.phase === 'vote' || room.phase === 'chat') return broadcast(room);
  }
  if (!room.players.some((x) => !x.left)) return destroyRoom(room);
  broadcast(room);
}

/* ------------------------ ম্যাচমেকিং ও শুরু ------------------------ */
// শুরুর নিয়ম: ৩+ জন হলে সংখ্যাগরিষ্ঠ "শুরু" ভোট দিলে, বা ১০ জন পূর্ণ হলে → ১০ সেকেন্ড পর শুরু
function checkStart(room) {
  if (room.phase !== 'waiting') return;
  const n = activePlayers(room).length;
  if (room.countdown) {
    if (n < MIN_PLAYERS) cancelCountdown(room);
    return;
  }
  const votes = countIn(room, room.startVotes);
  if (n >= MAX_PLAYERS || (n >= MIN_PLAYERS && votes * 2 > n)) beginCountdown(room);
}
function beginCountdown(room) {
  clearTimeout(room.timer);
  room.countdown = true;
  room.phaseEnds = Date.now() + DUR.start;
  room.timer = setTimeout(() => {
    room.timer = null;
    if (room.phase !== 'waiting') return;
    if (activePlayers(room).length < MIN_PLAYERS) return cancelCountdown(room);
    startGame(room);
  }, DUR.start);
  broadcast(room);
}
function cancelCountdown(room) {
  clearTimeout(room.timer);
  room.timer = null;
  room.countdown = false; room.phaseEnds = 0; room.startVotes = {};
  broadcast(room);
}
function findQuickRoom(mode) {
  let best = null;
  for (const r of rooms.values()) {
    if (r.isPrivate || r.mode !== mode || r.phase !== 'waiting' || r.players.length >= MAX_PLAYERS) continue;
    if (!best || r.players.length > best.players.length) best = r;
  }
  return best;
}

/* ---------------------------- মেসেজ হ্যান্ডলার ---------------------- */
function roomOf(pid) {
  const code = playerRoom.get(pid);
  return code ? rooms.get(code) : null;
}
const err = (client, msg) => send(client, { t: 'err', msg });

function onConnect(client) {
  send(client, { t: 'hello', online: clients.size });
  const room = roomOf(client.pid);
  const p = room && room.players.find((x) => x.pid === client.pid);
  if (room && p && !p.left) {
    clearTimeout(p.dropTimer);
    p.connected = true;
    room.emptySince = 0;
    room.players.forEach((o) => { if (o !== p && !o.left && o.connected) send(clients.get(o.pid), { t: 'rejoin', id: p.id }); });
    broadcast(room);
  } else {
    playerRoom.delete(client.pid);
    send(client, { t: 'lobby' });
  }
}

function onClose(client) {
  if (client.closed) return;
  client.closed = true;
  if (client.superseded || clients.get(client.pid) !== client) return;
  clients.delete(client.pid);
  const room = roomOf(client.pid);
  if (!room) return;
  const p = room.players.find((x) => x.pid === client.pid);
  if (!p || p.left) return;
  p.connected = false;
  if (room.phase === 'waiting') {
    // ১০ সেকেন্ডের মধ্যে ফিরে না এলে রুম থেকে সরিয়ে দিই
    p.dropTimer = setTimeout(() => { if (!p.connected) leaveRoom(client.pid); }, 10000);
    checkStart(room);
    return broadcast(room);
  }
  if (room.phase === 'explain' && room.order[room.turn] === p.id) shortenPhase(room, Math.min(6000, DUR.explain));
  maybeFinishVote(room);
  maybeFinishChat(room);
  broadcast(room);
  if (!room.players.some((x) => x.connected && !x.left)) room.emptySince = Date.now();
}

function onMessage(client, msg) {
  // সিগন্যালিং বাদে বাকি মেসেজে রেট লিমিট
  if (msg.t !== 'sig') {
    const now = Date.now();
    client.tokens = Math.min(20, client.tokens + ((now - client.tokenTs) / 1000) * 6);
    client.tokenTs = now;
    if (client.tokens < 1) return;
    client.tokens -= 1;
  }
  const pid = client.pid;
  const room = roomOf(pid);
  const me = room && room.players.find((p) => p.pid === pid && !p.left);

  switch (msg.t) {
    case 'ping':
      return send(client, { t: 'pong' });

    case 'quick': {
      if (me) return send(client, stateFor(room, pid));
      const mode = MODES.includes(msg.mode) ? msg.mode : 'both';
      const r = findQuickRoom(mode) || createRoom(mode, false);
      addPlayer(r, pid);
      checkStart(r);
      return broadcast(r);
    }

    case 'create': {
      if (me) return send(client, stateFor(room, pid));
          const mode = MODES.includes(msg.mode) ? msg.mode : 'both';
      const r = createRoom(mode, true);
      addPlayer(r, pid);
      return broadcast(r);
    }

    case 'join': {
      if (me) return send(client, stateFor(room, pid));
      const r = rooms.get(clean(msg.code, 8).toUpperCase());
      if (!r || !r.isPrivate) return err(client, 'রুমটি পাওয়া যায়নি। কোডটি ঠিক আছে কিনা দেখুন।');
      if (r.phase !== 'waiting') return err(client, 'এই রুমে খেলা শুরু হয়ে গেছে।');
      if (r.players.length >= MAX_PLAYERS) return err(client, 'রুম ভর্তি হয়ে গেছে (সর্বোচ্চ ১০ জন)।');
          addPlayer(r, pid);
      checkStart(r);
      return broadcast(r);
    }

    case 'startvote': { // "খেলা শুরু করুন" ভোট (আবার চাপলে বাতিল)
      if (!me || room.phase !== 'waiting' || room.countdown) return;
      if (activePlayers(room).length < MIN_PLAYERS) return;
      if (room.startVotes[me.id]) delete room.startVotes[me.id]; else room.startVotes[me.id] = true;
      checkStart(room);
      return broadcast(room);
    }

    case 'ready': { // আলোচনা শেষ, ভোটে যেতে রাজি (আবার চাপলে বাতিল)
      if (!me || room.phase !== 'chat') return;
      if (room.ready[me.id]) delete room.ready[me.id]; else room.ready[me.id] = true;
      maybeFinishChat(room);
      if (room.phase === 'chat') broadcast(room);
      return;
    }

    case 'leave': {
          leaveRoom(pid);
      return send(client, { t: 'lobby' });
    }

    case 'text': { // বর্ণনার সময় টেক্সট
      if (!me || room.phase !== 'explain' || room.mode === 'voice') return;
      if (room.order[room.turn] !== me.id) return;
      const text = clean(msg.text, 200);
      if (!text) return;
      if (room.explanations.filter((e) => e.turn === room.turn).length >= 6) return;
      room.explanations.push({ id: me.id, text, turn: room.turn });
      return broadcast(room);
    }

    case 'skip': { // "বলা শেষ"
      if (!me || room.phase !== 'explain' || room.order[room.turn] !== me.id) return;
      return advance(room);
    }

    case 'chat': {
      if (!me || (room.phase !== 'chat' && room.phase !== 'result')) return;
      const text = clean(msg.text, 200);
      if (!text) return;
      room.chat.push({ id: me.id, text, ts: Date.now() });
      if (room.chat.length > 100) room.chat.shift();
      return broadcast(room);
    }

    case 'vote': {
      if (!me || room.phase !== 'vote' || room.votes[me.id]) return;
      const target = room.players.find((p) => p.id === msg.target && !p.left);
      if (!target || target.id === me.id) return;
      room.votes[me.id] = target.id;
      maybeFinishVote(room);
      if (room.phase === 'vote') broadcast(room);
      return;
    }

    case 'sig': { // WebRTC সিগন্যাল শুধু একই রুমের মধ্যে রিলে
      if (!me || room.mode === 'text') return;
      const to = room.players.find((p) => p.id === msg.to && !p.left && p.connected);
      if (!to || to === me) return;
      let data = msg.data;
      if (!data || typeof data !== 'object' || JSON.stringify(data).length > 12000) return;
      return send(clients.get(to.pid), { t: 'sig', from: me.id, data });
    }
    default:
  }
}

/* ------------------------------ HTTP -------------------------------- */
function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    list.push({
      urls: process.env.TURN_URL.split(',').map((s) => s.trim()).filter(Boolean),
      username: process.env.TURN_USER || '',
      credential: process.env.TURN_PASS || '',
    });
  }
  return list;
}

const INDEX = path.join(__dirname, 'index.html');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (obj, code) => {
    res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (u.pathname === '/' || u.pathname === '/index.html') {
    fs.readFile(INDEX, (e, data) => {
      if (e) { res.writeHead(500); return res.end('index.html পাওয়া যায়নি'); }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache',
        'Permissions-Policy': 'microphone=(self)', 'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    });
  } else if (u.pathname === '/api/config') {
    json({ iceServers: iceServers(), min: MIN_PLAYERS, max: MAX_PLAYERS });
  } else if (u.pathname === '/api/room') {
    const r = rooms.get(clean(u.searchParams.get('code'), 8).toUpperCase());
    if (!r || !r.isPrivate) return json({ ok: false });
    json({ ok: true, mode: r.mode, players: r.players.length, min: MIN_PLAYERS, max: MAX_PLAYERS, open: r.phase === 'waiting' && r.players.length < MAX_PLAYERS });
  } else if (u.pathname === '/health') {
    json({ ok: true, online: clients.size, rooms: rooms.size });
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('পাওয়া যায়নি');
  }
});
server.on('upgrade', acceptUpgrade);

/* হার্টবিট + ক্লিনআপ */
setInterval(() => {
  const now = Date.now();
  for (const c of clients.values()) {
    if (now - c.lastSeen > 70000) { try { c.socket.destroy(); } catch (e) { /* ignore */ } continue; }
    try { c.socket.write(frame(0x9, Buffer.alloc(0))); } catch (e) { /* ignore */ }
  }
}, 25000).unref();

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const anyone = room.players.some((p) => p.connected && !p.left);
    if (!anyone) {
      if (!room.emptySince) room.emptySince = now;
      if (now - room.emptySince > 120000) destroyRoom(room);
    }
  }
  // অনলাইন সংখ্যা সবাইকে জানাই
  for (const c of clients.values()) {
    send(c, { t: 'online', n: clients.size });
  }
}, 5000).unref();

server.listen(PORT, () => console.log('ইম্পোস্টার কে? চলছে → http://localhost:' + PORT));

module.exports = { server };
