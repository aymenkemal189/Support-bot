// Hulu Bet Support Bot — users <-> admin/agents relay. No database. Webhook (Render free sleep OK).
// ENV: BOT_TOKEN, ADMIN_ID, AGENT_IDS (comma separated, optional), COOLDOWN_MIN (default 5)
const http = require('http');
const crypto = require('crypto');

const T = process.env.BOT_TOKEN;
const ADMIN = String(process.env.ADMIN_ID || '').trim();
const AGENTS = (process.env.AGENT_IDS || process.env.AGENT_ID || '').split(',').map(x => x.trim()).filter(Boolean);
const STAFF = [...new Set([ADMIN, ...AGENTS])];
const CD = (Number(process.env.COOLDOWN_MIN) || 5) * 60000;
const PORT = process.env.PORT || 3000;
const BASE = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '').replace(/\/$/, '');
if (!T || !ADMIN) { console.error('BOT_TOKEN and ADMIN_ID required'); process.exit(1); }
const SECRET = crypto.createHash('sha256').update(T).digest('hex').slice(0, 32);

const api = (method, body) =>
  fetch(`https://api.telegram.org/bot${T}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json()).catch(e => ({ ok: false, description: String(e) }));

// Category buttons (button text -> label shown to staff)
const CATS = {
  '🎁 የቦነስ ጉዳይ': '🎁 ቦነስ (Bonus)',
  '💸 የገንዘብ ማውጣት ጉዳይ': '💸 ገንዘብ ማውጣት (Withdrawal)',
  '💰 የገንዘብ ማስገባት ጉዳይ': '💰 ገንዘብ ማስገባት (Deposit)',
  '🎮 የጨዋታ ጉዳይ': '🎮 ጨዋታ (Game)',
  '📝 አስተያየት': '📝 አስተያየት (Feedback)',
  '📢 ማስታወቂያ': '📢 ማስታወቂያ (Advertising)',
  '👨‍💼 አድሚን ለማናገር': '👨‍💼 አድሚን ማናገር (Admin)',
};
const names = Object.keys(CATS);
const KB = {
  keyboard: [[{ text: names[0] }, { text: names[1] }], [{ text: names[2] }, { text: names[3] }],
    [{ text: names[4] }, { text: names[5] }], [{ text: names[6] }]],
  resize_keyboard: true,
};
const CAPTIONABLE = ['photo', 'video', 'document', 'audio', 'voice', 'animation'];

// In-memory state (resets when the free server sleeps — fine, no DB)
const lastSent = new Map(), pickedCat = new Map(), lastGroup = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of lastSent) if (now - v > CD) { lastSent.delete(k); lastGroup.delete(k); }
  if (pickedCat.size > 5000) pickedCat.clear();
}, 600000).unref();

async function handle(u) {
  const msg = u.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private') return;
  const uid = String(msg.from.id);

  if (msg.text && msg.text.trim() === '/id')
    return api('sendMessage', { chat_id: uid, text: '🆔 ' + uid });

  // ---------- ADMIN / AGENT ----------
  if (STAFF.includes(uid)) {
    if (msg.text && msg.text.startsWith('/start'))
      return api('sendMessage', { chat_id: uid, text: '✅ ዝግጁ ነው።\nተጠቃሚ መልእክት ሲልክ እዚህ ይደርስሃል። ለመመለስ የመልእክቱን Reply አድርግ።' });
    const r = msg.reply_to_message;
    const src = r && (r.text || r.caption || '');
    const m = src && src.match(/🆔 (\d+)/);
    if (!m) return api('sendMessage', { chat_id: uid, text: '↩️ ለመመለስ የተጠቃሚውን መልእክት (🆔 ያለበትን) Reply አድርግ።' });
    const res = msg.text
      ? await api('sendMessage', { chat_id: m[1], text: '💬 Hulu Bet Support:\n\n' + msg.text, reply_markup: KB })
      : await api('copyMessage', { chat_id: m[1], from_chat_id: uid, message_id: msg.message_id });
    if (!res.ok) return api('sendMessage', { chat_id: uid, text: '❌ አልደረሰም: ' + res.description, reply_to_message_id: msg.message_id });
    const who = [msg.from.first_name, msg.from.username && '@' + msg.from.username].filter(Boolean).join(' ');
    for (const s of STAFF) if (s !== uid)
      await api('sendMessage', { chat_id: s, text: `✅ ${who} መለሰ → 🆔 ${m[1]}\n\n${msg.text || msg.caption || '[ሚዲያ]'}` });
    return api('setMessageReaction', { chat_id: uid, message_id: msg.message_id, reaction: [{ type: 'emoji', emoji: '👍' }] });
  }

  // ---------- USER ----------
  if (msg.text && msg.text.startsWith('/start'))
    return api('sendMessage', {
      chat_id: uid,
      text: '👋 እንኳን ወደ Hulu Bet Support በደህና መጡ!\n\nጉዳይዎን ከታች ካሉት ቁልፎች ይምረጡ፣ ከዚያ መልእክትዎን ይጻፉ 👇\n\n⏱ በየ 5 ደቂቃ አንድ መልእክት ብቻ መላክ ይቻላል።',
      reply_markup: KB,
    });

  if (msg.text && CATS[msg.text]) {
    pickedCat.set(uid, CATS[msg.text]);
    return api('sendMessage', { chat_id: uid, text: `${CATS[msg.text]}\n\n✍️ አሁን መልእክትዎን ይጻፉ (ፎቶ/ቪዲዮም መላክ ይችላሉ)።`, reply_markup: KB });
  }

  // Cooldown (album parts of the same send bypass it)
  const now = Date.now();
  const gid = msg.media_group_id;
  const sameAlbum = gid && lastGroup.get(uid) === gid;
  if (!sameAlbum) {
    const wait = (lastSent.get(uid) || 0) + CD - now;
    if (wait > 0)
      return api('sendMessage', {
        chat_id: uid,
        text: `⏳ አድሚን የሌሎችን መልእክት እያስተናገደ ነው።\nእባክዎ ለ ${Math.ceil(wait / 60000)} ደቂቃ ይጠብቁና ደግመው ይላኩ።`,
        reply_markup: KB,
      });
  }

  const f = msg.from;
  const name = [f.first_name, f.last_name].filter(Boolean).join(' ');
  const header = `📂 ${pickedCat.get(uid) || '❔ ያልተመረጠ'}\n👤 ${name}${f.username ? ' @' + f.username : ''}\n🆔 ${uid}`;
  let ok = false;
  for (const to of STAFF) {
    let r1;
    if (msg.text) r1 = await api('sendMessage', { chat_id: to, text: (header + '\n\n' + msg.text).slice(0, 4096) });
    else if (CAPTIONABLE.some(k => msg[k]))
      r1 = await api('copyMessage', { chat_id: to, from_chat_id: uid, message_id: msg.message_id, caption: (header + '\n\n' + (msg.caption || '')).slice(0, 1024) });
    else {
      const h = await api('sendMessage', { chat_id: to, text: header });
      r1 = h.ok ? await api('copyMessage', { chat_id: to, from_chat_id: uid, message_id: msg.message_id, reply_to_message_id: h.result.message_id }) : h;
    }
    if (r1.ok) ok = true;
  }
  if (ok) { lastSent.set(uid, now); if (gid) lastGroup.set(uid, gid); pickedCat.delete(uid); }
  if (sameAlbum) return;
  return api('sendMessage', {
    chat_id: uid,
    text: ok ? '✅ መልእክትዎ ደርሶናል፣ በቅርቡ እንመልሳለን።\n⏱ ቀጣዩን መልእክት ከ 5 ደቂቃ በኋላ መላክ ይችላሉ።' : '⚠️ ችግር ተፈጥሯል፣ እባክዎ ደግመው ይሞክሩ።',
    reply_markup: KB,
  });
}

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/hook') {
    if (req.headers['x-telegram-bot-api-secret-token'] !== SECRET) { res.writeHead(403); return res.end(); }
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', async () => {
      try { await handle(JSON.parse(body)); } catch (e) { console.error(e); }
      res.writeHead(200); res.end('ok');
    });
  } else if (req.url === '/setup') {
    // Open https://YOUR-APP.onrender.com/setup in a browser: re-registers the webhook and shows its status
    (async () => {
      const url = (BASE || 'https://' + req.headers.host) + '/hook';
      const set = await api('setWebhook', { url, secret_token: SECRET, allowed_updates: ['message'] });
      const info = await api('getWebhookInfo', {});
      const me = await api('getMe', {});
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ bot: me.result && me.result.username, setWebhook: set, webhook: info.result }, null, 2));
    })();
  } else { res.writeHead(200); res.end('Support bot running'); }
}).listen(PORT, async () => {
  console.log('Listening on', PORT);
  if (BASE) console.log('setWebhook:', JSON.stringify(await api('setWebhook', {
    url: BASE + '/hook', secret_token: SECRET, allowed_updates: ['message'],
  })));
  else console.log('Set RENDER_EXTERNAL_URL or PUBLIC_URL to register webhook');
});
