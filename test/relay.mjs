// Tiny in-memory relay for tests. Follows the replace-by-slot rule real relays use.
import { WebSocketServer } from 'ws';
export function startRelay(port = 0) {
  const store = new Map(); const subs = new Map();
  const wss = new WebSocketServer({ port });
  const d = (e) => `${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1]}`;
  const hit = (f, e) => f.kinds.includes(e.kind) && e.tags.some((t) => t[0] === 't' && f['#t'].includes(t[1]));
  wss.on('connection', (ws) => {
    subs.set(ws, new Map());
    ws.on('close', () => subs.delete(ws));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m[0] === 'REQ') {
        subs.get(ws).set(m[1], m[2]);
        for (const e of store.values()) if (hit(m[2], e)) ws.send(JSON.stringify(['EVENT', m[1], e]));
        ws.send(JSON.stringify(['EOSE', m[1]]));
      } else if (m[0] === 'EVENT') {
        const e = m[1]; const old = store.get(d(e));
        if (!old || e.created_at > old.created_at || (e.created_at === old.created_at && e.id < old.id)) {
          store.set(d(e), e);
          for (const [s, fs] of subs) for (const [id, f] of fs) if (hit(f, e)) s.send(JSON.stringify(['EVENT', id, e]));
        }
        ws.send(JSON.stringify(['OK', e.id, true, '']));
      }
    });
  });
  return new Promise((res) => wss.on('listening', () => res({ url: `ws://127.0.0.1:${wss.address().port}`, store, close: () => { for (const c of wss.clients) c.terminate(); wss.close(); } })));
}
