// Reads live chat while you stream, so chat commands (!socials, !discord …) can show graphics on stream.
// Twitch: anonymous read-only IRC (no login needed). YouTube: the connected channel's active broadcast (read-only).
'use strict';
const tls = require('tls');
let ctx = null, tw = null, yt = null;

function emit(platform, user, text) { ctx.send('chat-msg', { platform, user, text: String(text || '').slice(0, 500), t: Date.now() }); }
function status(platform, state, detail) { ctx.send('chat-state', { platform, state, detail: detail || '' }); }

function startTwitch(channel) {
  stopTwitch();
  const ch = String(channel || '').trim().toLowerCase().replace(/^.*twitch\.tv\//, '').replace(/[^a-z0-9_]/g, '');
  if (!ch) return;
  let buf = '', retry = 0;
  const open = () => {
    const s = tls.connect(6697, 'irc.chat.twitch.tv', { servername: 'irc.chat.twitch.tv' });
    tw = { sock: s, ch, stop: false };
    s.setEncoding('utf8');
    s.on('secureConnect', () => { s.write('CAP REQ :twitch.tv/tags\r\nPASS SCHMOOPIIE\r\nNICK justinfan' + (10000 + Math.floor(Math.random() * 80000)) + '\r\nJOIN #' + ch + '\r\n'); retry = 0; status('twitch', 'on', ch); });
    s.on('data', (d) => {
      buf += d; const lines = buf.split('\r\n'); buf = lines.pop();
      for (const l of lines) {
        if (l.startsWith('PING')) { s.write('PONG :tmi.twitch.tv\r\n'); continue; }
        const m = l.match(/^(?:@(\S+) )?:(\w+)!\S+ PRIVMSG #\w+ :(.*)$/);
        if (m) { const dn = (m[1] || '').match(/display-name=([^;]*)/); emit('twitch', (dn && dn[1]) || m[2], m[3]); }
      }
    });
    const again = () => { if (!tw || tw.stop || tw.sock !== s) return; status('twitch', 'retry'); setTimeout(() => { if (tw && !tw.stop && tw.sock === s) open(); }, Math.min(30000, 2000 * ++retry)); };
    s.on('error', again); s.on('close', again);
  };
  open();
}
function stopTwitch() { if (tw) { tw.stop = true; try { tw.sock.end(); tw.sock.destroy(); } catch (_) {} tw = null; status('twitch', 'off'); } }

async function startYouTube(api) {
  stopYouTube();
  const me = { stop: false, token: '' }; yt = me;
  let chatId = '';
  for (let i = 0; i < 20 && !me.stop && !chatId; i++) {   // the broadcast may take a moment to become active after going live
    try {
      const j = await api('GET', 'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=5');
      const b = (j.items || []).find((x) => x.snippet && x.snippet.liveChatId); if (b) chatId = b.snippet.liveChatId;
    } catch (e) { status('youtube', 'error', e.message); return; }
    if (!chatId) await new Promise((r) => setTimeout(r, 15000));
  }
  if (!chatId || me.stop) { if (!me.stop) status('youtube', 'error', 'No active YouTube broadcast found.'); return; }
  status('youtube', 'on');
  let first = true;
  while (!me.stop) {
    let wait = 8000;
    try {
      const j = await api('GET', `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${encodeURIComponent(chatId)}&part=snippet,authorDetails&maxResults=200${me.token ? '&pageToken=' + me.token : ''}`);
      me.token = j.nextPageToken || me.token;
      if (!first) for (const it of j.items || []) emit('youtube', it.authorDetails && it.authorDetails.displayName, it.snippet && it.snippet.displayMessage);
      first = false;   // skip the backlog that existed before we joined
      wait = Math.max(8000, j.pollingIntervalMillis || 0);   // keeps a long stream inside YouTube's daily API quota
    } catch (e) { status('youtube', 'error', e.message); wait = 30000; }
    await new Promise((r) => setTimeout(r, wait));
  }
}
function stopYouTube() { if (yt) { yt.stop = true; yt = null; status('youtube', 'off'); } }

module.exports = {
  init(c) { ctx = c; },
  start(cfg, ytApi) { const ch = cfg || {}; if (ch.twitch) startTwitch(ch.twitch); if (ch.youtube && ytApi) startYouTube(ytApi).catch(() => {}); },
  stop() { stopTwitch(); stopYouTube(); },
};
