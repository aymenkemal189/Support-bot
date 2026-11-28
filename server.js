// Hulu Bet Support Bot — Telegram <-> Admin relay. No database. Webhook (works with Render free sleep).
// ENV: BOT_TOKEN, ADMIN_ID, AGENT_IDS (comma separated, optional)   (RENDER_EXTERNAL_URL is set by Render automatically)
const http = require('http');
const crypto = require('crypto');

const T = process.env.BOT_TOKEN;
const ADMIN = String(process.env.ADMIN_ID || '').trim();
const AGENTS = (process.env.AGENT_IDS || process.env.AGENT_ID || '').split(',').map(x => x.trim()).filter(Boolean);
const STAFF = [...new Set([ADMIN, ...AGENTS])];
const PORT = process.env.PORT || 3000;
const BASE = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '').replace(/\/$/, '');
if (!T || !ADMIN) { console.error('BOT_TOKEN and ADMIN_ID required'); process.exit(1); }
const SECRET = crypto.createHash('sha256').update(T).digest('hex').slice(0, 32);

const api = (method, body) =>
  fetch(`https://api.telegram.org/bot${T}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then(r => r.json()).catch(e => ({ ok: false, description: String(e) }));

const BTN = '💬 አናግሩኝ';
const KB = { keyboard: [[{ text: BTN }]], resize_keyboard: true };
const CAPTIONABLE = ['photo', 'video', 'document', 'audio', 'voice', 'animation'];

async function handle(u) {
  const msg = u.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private') return;
  const uid = String(msg.from.id);

  // ---------- ADMIN / AGENT ----------
  if (STAFF.includes(uid)) {
    if (msg.text && msg.text.startsWith('/start'))
      return api('sendMessage', { chat_id: uid, text: '✅ ዝግጁ ነው።\nተጠቃሚ መልእክት ሲልክ እዚህ ይደርስሃል። ለመመለስ የመልእክቱን Reply አድርግ።' });
    const r = msg.reply_to_message;
    const src = r && (r.text || r.caption || '');
    const m = src && src.match(/🆔 (\d+)/);
    if (!m) return api('sendMessage', { chat_id: uid, text: '↩️ ለመመለስ የተጠቃሚውን መልእክት (🆔 ያለበትን) Reply አድርግ።' });
    const res = msg.text
      ? await api('sendMessage', { chat_id: m[1], text: msg.text })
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
      text: '👋 እንኳን ወደ Hulu Bet Support በደህና መጡ!\nቅሬታዎን ወይም ጥያቄዎን እዚህ ይጻፉ፣ በቅርቡ እንመልሳለን።\n\nለመጀመር ከታች ያለውን ቁልፍ ይጫኑ 👇',
      reply_markup: KB,
    });
  if (msg.text === BTN)
    return api('sendMessage', { chat_id: uid, text: '✍️ እሺ፣ ቅሬታዎን ወይም ጥያቄዎን አሁን ይጻፉ (ፎቶ/ቪዲዮም መላክ ይችላሉ)።', reply_markup: KB });

  const f = msg.from;
  const name = [f.first_name, f.last_name].filter(Boolean).join(' ');
  const header = `👤 ${name}${f.username ? ' @' + f.username : ''}\n🆔 ${uid}`;
  let ok = false;
  for (const to of STAFF) {
    let r1;
    if (msg.text) r1 = await api('sendMessage', { chat_id: to, text: header + '\n\n' + msg.text });
    else if (CAPTIONABLE.some(k => msg[k]))
      r1 = await api('copyMessage', { chat_id: to, from_chat_id: uid, message_id: msg.message_id, caption: (header + '\n\n' + (msg.caption || '')).slice(0, 1024) });
    else {
      const h = await api('sendMessage', { chat_id: to, text: header });
      r1 = h.ok ? await api('copyMessage', { chat_id: to, from_chat_id: uid, message_id: msg.message_id, reply_to_message_id: h.result.message_id }) : h;
    }
    if (r1.ok) ok = true;
  }
  return api('sendMessage', { chat_id: uid, text: ok ? '✅ መልእክትዎ ደርሶናል፣ በቅርቡ እንመልሳለን።' : '⚠️ ችግር ተፈጥሯል፣ እባክዎ ደግመው ይሞክሩ።', reply_markup: KB });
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
  } else { res.writeHead(200); res.end('Support bot running'); }
}).listen(PORT, async () => {
  console.log('Listening on', PORT);
  if (BASE) console.log('setWebhook:', JSON.stringify(await api('setWebhook', {
    url: BASE + '/hook', secret_token: SECRET, allowed_updates: ['message'], drop_pending_updates: false,
  })));
  else console.log('Set RENDER_EXTERNAL_URL or PUBLIC_URL to register webhook');
});
