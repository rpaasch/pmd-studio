// PMD Studio live: one room per shared document, where everyone who has the
// link meets. The room only passes messages on and keeps them for latecomers;
// it cannot read them. The key is in the part of the link after #, which no
// browser sends to a server, so text, pictures and names are encrypted on the
// devices (AES-GCM) before they reach Cloudflare.
//
// Writing needs the write token, which only the edit link gives. The room
// keeps the token's SHA-256, set by whoever opens the room first. The read
// link has the key but not the token: it can read and show where it is, not
// change the document.
//
// A room is deleted 30 days after the last change.

const KEEP_MS = 30 * 24 * 3600 * 1000;
const CHUNK = 1_000_000; // characters per stored row; SQLite rows stay under 2 MB
const MAX_MESSAGE = 24_000_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9_-]{16,64})$/);
    if (!m) return new Response("PMD Studio live", { status: url.pathname === "/" ? 200 : 404 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    // Apps (file:// and app pages) send no Origin or "null"; browsers send theirs.
    if (origin && origin !== "null" && !allowed.includes(origin) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return new Response("origin not allowed", { status: 403 });
    }
    return env.ROOMS.getByName(m[1]).fetch(request);
  },
};

const b64 = (u8) => btoa(String.fromCharCode(...u8));
async function sha256b64(text) {
  const bin = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", bin)));
}

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS log (seq INTEGER, part INTEGER, d TEXT, PRIMARY KEY (seq, part))");
  }
  meta(k) { const r = [...this.sql.exec("SELECT v FROM meta WHERE k = ?", k)]; return r.length ? r[0].v : null; }
  setMeta(k, v) { this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v); }
  store(seq, d) { for (let i = 0, p = 0; i < d.length || p === 0; i += CHUNK, p++) this.sql.exec("INSERT INTO log (seq, part, d) VALUES (?, ?, ?)", seq, p, d.slice(i, i + CHUNK)); }
  all() {
    const out = [];
    for (const r of this.sql.exec("SELECT seq, part, d FROM log ORDER BY seq, part")) {
      const last = out[out.length - 1];
      if (last && last.s === r.seq) last.d += r.d; else out.push({ s: r.seq, d: r.d });
    }
    return out;
  }

  async fetch() {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ id: crypto.randomUUID().slice(0, 8), role: null });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  send(ws, m) { try { ws.send(JSON.stringify(m)); } catch {} }
  others(ws, m) {
    const s = JSON.stringify(m);
    for (const o of this.ctx.getWebSockets()) if (o !== ws && o.deserializeAttachment().role) try { o.send(s); } catch {}
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return this.send(ws, { t: "err", m: "too large" });
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment();

    if (m.t === "hello") {
      let hash = this.meta("writeHash");
      let role = "read";
      if (m.write) {
        const h = await sha256b64(m.write);
        if (!hash && m.create === h) { this.setMeta("writeHash", h); hash = h; }
        if (hash && h === hash) role = "write";
      }
      if (!hash) return this.send(ws, { t: "err", m: "no such room" });
      me.role = role;
      ws.serializeAttachment(me);
      const peers = this.ctx.getWebSockets().filter((o) => o !== ws && o.deserializeAttachment().role).map((o) => o.deserializeAttachment().id);
      return this.send(ws, { t: "init", role, id: me.id, peers, updates: this.all() });
    }
    if (!me.role) return;

    if (m.t === "a" && typeof m.d === "string") return this.others(ws, { t: "a", d: m.d, from: me.id });
    if (me.role !== "write") return this.send(ws, { t: "err", m: "read only" });

    if (m.t === "u" && typeof m.d === "string") {
      const seq = Number(this.meta("seq") || 0) + 1;
      this.setMeta("seq", String(seq));
      this.store(seq, m.d);
      await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
      this.send(ws, { t: "ack", s: seq });
      return this.others(ws, { t: "u", d: m.d, s: seq });
    }
    // A writer's snapshot of the whole document replaces the log up to `upto`.
    if (m.t === "snap" && typeof m.d === "string" && Number.isInteger(m.upto)) {
      const seq = Number(this.meta("seq") || 0);
      if (m.upto > seq) return;
      this.sql.exec("DELETE FROM log WHERE seq <= ?", m.upto);
      this.store(m.upto, m.d);
      return;
    }
  }

  webSocketClose(ws) {
    const me = ws.deserializeAttachment();
    if (me.role) this.others(ws, { t: "leave", from: me.id });
    try { ws.close(); } catch {}
  }
  webSocketError(ws) { this.webSocketClose(ws); }

  async alarm() { await this.ctx.storage.deleteAll(); }
}
