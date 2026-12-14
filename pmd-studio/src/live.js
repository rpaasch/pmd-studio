// Live editing with others, through a room on Cloudflare (live/src/index.js).
//
// The document is a Yjs document: the text and the CSS as shared text, the
// metadata, the form and the pictures as values. Every change is encrypted
// here with AES-GCM before it is sent; the key is derived from the part of
// the link after #, which is never sent anywhere. The room stores and passes
// on what it cannot read.
//
//   edit link:  …#rediger=<secret>          the secret gives the room, the key and the write token
//   read link:  …#laes=<room>.<key>         the room and the key, not the write token
//
// Presence (names, colours, cursors and which part someone is writing in) is
// a Yjs awareness state, encrypted the same way and never stored.

import * as Y from "yjs";
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";

export const SERVER = "wss://pmd-studio-live.78fvr47qyz.workers.dev/room/";
export const WEB = "https://rpaasch.github.io/pmd-studio/";

const ADJ = ["Skør", "Modig", "Glad", "Kvik", "Vild", "Rolig", "Sjov", "Klog", "Lun", "Flink", "Frisk", "Raket", "Lyn", "Stjerne", "Sol", "Storm", "Tåge", "Kæk", "Snu", "Munter",
  "Fjollet", "Mystisk", "Venlig", "Travl", "Nysgerrig", "Elegant", "Lille", "Stor", "Sød", "Tapper"];
const GØR = ["Dansende", "Syngende", "Flyvende", "Hoppende", "Snorkende", "Fløjtende", "Grinende", "Gyngende", "Svævende", "Løbende",
  "Nynnende", "Vinkende", "Smilende", "Blinkende", "Rullende", "Brummende", "Tænkende", "Drømmende", "Sejlende", "Jonglerende"];
const DYR = ["Ugle", "Mus", "Snegl", "Odder", "Ræv", "Pindsvin", "Måge", "Egern", "Hare", "Grævling", "Sæl", "Krage", "Bæver", "Elg", "Frø", "Panda", "Lama", "Hval", "Myre", "Spurv",
  "Pingvin", "Flamingo", "Blæksprutte", "Søhest", "Dovendyr", "Vaskebjørn", "Gedde", "Rensdyr", "Mariehøne", "Humlebi"];
const COLORS = ["#e5484d", "#f76b15", "#ffb224", "#30a46c", "#12a594", "#0090ff", "#3e63dd", "#8e4ec6", "#d6409f", "#978365"];
// Three words: KvikDansendeOdder, TågeSnorkendePingvin … (30 × 20 × 30 = 18.000 names).
const pick = (list) => list[(Math.random() * list.length) | 0];
export const randomName = () => pick(ADJ) + pick(GØR) + pick(DYR);
export const randomColor = () => COLORS[(Math.random() * COLORS.length) | 0];

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const url64 = (u8) => b64(u8).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unurl64 = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

async function derive(secret, info, bytes) {
  const k = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode("pmd-studio-live"), info: enc.encode(info) }, k, bytes * 8));
}

/** The keys from a link (or its part after #), or null. */
export async function parseLink(text) {
  const h = String(text || "").replace(/^[^#]*#/, "");
  const p = new URLSearchParams(h);
  if (p.get("rediger")) {
    const secret = unurl64(p.get("rediger"));
    if (secret.length !== 32) return null;
    return { secret, room: url64(await derive(secret, "room", 16)), key: await derive(secret, "key", 32), write: await derive(secret, "write", 32) };
  }
  if (p.get("laes")) {
    const [room, key] = p.get("laes").split(".");
    if (!room || !key) return null;
    const k = unurl64(key);
    return k.length === 32 ? { room, key: k, write: null } : null;
  }
  return null;
}
export async function newKeys() {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  return parseLink("#rediger=" + url64(secret));
}
export function links(keys) {
  return {
    edit: keys.secret ? WEB + "#rediger=" + url64(keys.secret) : null,
    read: WEB + "#laes=" + keys.room + "." + url64(keys.key),
  };
}

async function seal(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function open(key, text) {
  const all = unb64(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(0, 12) }, key, all.subarray(12)));
}

/**
 * A live session. `hooks`:
 *   local()        → {style, meta, form, assets} as they are here now
 *   remote(parts)  → parts changed by others ({style}, {meta}, …)
 *   status(s)      → "connecting" | "live" | "offline" | "error: …"
 *   peers()        → someone came, left or moved
 */
export class Live {
  constructor(keys, hooks, me) {
    this.keys = keys;
    this.hooks = hooks;
    this.doc = new Y.Doc();
    this.body = this.doc.getText("body");
    this.style = this.doc.getText("style");
    this.values = this.doc.getMap("values");
    this.assets = this.doc.getMap("assets");
    this.awareness = new Awareness(this.doc);
    this.awareness.setLocalStateField("user", { name: me.name, color: me.color, colorLight: me.color + "33" });
    this.role = keys.write ? "write" : "read";
    this.seq = 0;
    this.pending = [];
    this.byServer = new Map(); // server connection id → awareness client ids
    this.closed = false;
    this.retry = 0;
  }

  async start(initial) {
    this.cryptoKey = await crypto.subtle.importKey("raw", this.keys.key, "AES-GCM", false, ["encrypt", "decrypt"]);
    // A new room starts from this document; a room joined starts from the room.
    if (initial) {
      this.doc.transact(() => {
        this.body.insert(0, initial.body);
        this.style.insert(0, initial.style);
        this.values.set("meta", JSON.stringify(initial.meta));
        this.values.set("form", JSON.stringify(initial.form));
        for (const a of initial.assets) this.assets.set(a.id, JSON.stringify(a));
      }, "local");
    }
    this.doc.on("update", (u, origin) => { if (origin !== "remote") this.queue(u); });
    this.awareness.on("update", ({ added, updated, removed }, origin) => {
      if (origin !== "remote") this.sendAwareness();
      if (added.length + updated.length + removed.length) this.hooks.peers();
    });
    this.style.observe((e) => { if (!e.transaction.local || e.transaction.origin === "remote") this.hooks.remote({ style: this.style.toString() }); });
    this.values.observe((e) => {
      if (e.transaction.origin !== "remote") return;
      const parts = {};
      for (const k of e.keysChanged) try { parts[k] = JSON.parse(this.values.get(k)); } catch {}
      this.hooks.remote(parts);
    });
    this.assets.observe((e) => { if (e.transaction.origin === "remote") this.hooks.remote({ assets: this.assetList() }); });
    this.connect();
  }
  assetList() { return [...this.assets.values()].map((v) => { try { return JSON.parse(v); } catch { return null; } }).filter(Boolean); }

  connect() {
    if (this.closed) return;
    this.hooks.status("connecting");
    const ws = new WebSocket(SERVER + this.keys.room);
    this.ws = ws;
    ws.onopen = async () => {
      const hello = { t: "hello" };
      if (this.keys.write) {
        hello.write = b64(this.keys.write);
        hello.create = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", this.keys.write)));
      }
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = (e) => this.receive(JSON.parse(e.data)).catch((err) => console.warn("live", err));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ready = false;
      this.hooks.status("offline");
      if (this.closed) return;
      const wait = Math.min(30000, 1000 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.connect(), wait);
    };
  }

  async receive(m) {
    if (m.t === "init") {
      this.role = m.role;
      this.retry = 0;
      let n = 0;
      for (const u of m.updates) {
        try { Y.applyUpdate(this.doc, await open(this.cryptoKey, u.d), "remote"); } catch (e) { console.warn("live: could not read an update", e); }
        this.seq = Math.max(this.seq, u.s);
        n++;
      }
      this.ready = true;
      this.hooks.status("live");
      this.hooks.remote({ all: true });
      // What was written here while offline (or the whole document, for a new room).
      if (this.role === "write") {
        const first = !m.updates.length;
        const out = first ? [Y.encodeStateAsUpdate(this.doc)] : this.pending.splice(0);
        if (first) this.pending = [];
        for (const u of out) await this.send(u);
        if (n > 40) this.snapshot();
      } else this.pending = [];
      this.sendAwareness();
    } else if (m.t === "u") {
      Y.applyUpdate(this.doc, await open(this.cryptoKey, m.d), "remote");
      this.seq = Math.max(this.seq, m.s);
    } else if (m.t === "ack") {
      this.seq = Math.max(this.seq, m.s);
      if (++this.acks % 200 === 0) this.snapshot();
    } else if (m.t === "a") {
      const u = await open(this.cryptoKey, m.d);
      const before = new Set(this.awareness.getStates().keys());
      applyAwarenessUpdate(this.awareness, u, "remote");
      const ids = this.byServer.get(m.from) || new Set();
      for (const id of this.awareness.getStates().keys()) if (!before.has(id) && id !== this.doc.clientID) ids.add(id);
      // Someone new: show them where we are.
      if (!this.byServer.has(m.from)) this.sendAwareness();
      this.byServer.set(m.from, ids);
    } else if (m.t === "leave") {
      const ids = this.byServer.get(m.from);
      if (ids) removeAwarenessStates(this.awareness, [...ids], "remote");
      this.byServer.delete(m.from);
      this.hooks.peers();
    } else if (m.t === "err") {
      if (m.m === "no such room") { this.closed = true; this.hooks.status("error: Rummet findes ikke længere."); }
      else if (m.m === "read only") this.hooks.status("readonly");
    }
  }
  acks = 0;

  queue(u) {
    if (this.role !== "write") return;
    if (this.ready) this.send(u); else this.pending.push(u);
  }
  async send(u) {
    if (!this.ws || this.ws.readyState !== 1) { this.pending.push(u); return; }
    this.ws.send(JSON.stringify({ t: "u", d: await seal(this.cryptoKey, u) }));
  }
  async snapshot() {
    if (this.role !== "write" || !this.ready) return;
    const upto = this.seq;
    this.ws.send(JSON.stringify({ t: "snap", upto, d: await seal(this.cryptoKey, Y.encodeStateAsUpdate(this.doc)) }));
  }
  async sendAwareness() {
    if (!this.ws || this.ws.readyState !== 1 || !this.ready) return;
    const u = encodeAwarenessUpdate(this.awareness, [this.doc.clientID]);
    this.ws.send(JSON.stringify({ t: "a", d: await seal(this.cryptoKey, u) }));
  }

  /** Takes local changes to the CSS, the metadata, the form and the pictures into the shared document. */
  pushLocal() {
    if (this.role !== "write") return;
    const l = this.hooks.local();
    this.doc.transact(() => {
      const cur = this.style.toString();
      if (cur !== l.style) {
        // Only the part that changed, so changes from others elsewhere survive.
        let a = 0;
        while (a < cur.length && a < l.style.length && cur[a] === l.style[a]) a++;
        let b = 0;
        while (b < cur.length - a && b < l.style.length - a && cur[cur.length - 1 - b] === l.style[l.style.length - 1 - b]) b++;
        this.style.delete(a, cur.length - a - b);
        this.style.insert(a, l.style.slice(a, l.style.length - b));
      }
      for (const k of ["meta", "form"]) {
        const v = JSON.stringify(l[k]);
        if (this.values.get(k) !== v) this.values.set(k, v);
      }
      const ids = new Set();
      for (const a of l.assets) {
        ids.add(a.id);
        const v = JSON.stringify(a);
        if (this.assets.get(a.id) !== v) this.assets.set(a.id, v);
      }
      for (const id of [...this.assets.keys()]) if (!ids.has(id)) this.assets.delete(id);
    }, "local");
  }

  /** Others here now: [{id, name, color, lock, cursor}]. */
  others() {
    const out = [];
    for (const [id, st] of this.awareness.getStates()) {
      if (id === this.doc.clientID || !st.user) continue;
      out.push({ id, name: st.user.name, color: st.user.color, lock: st.lock || null, cursor: st.cursor || null, role: st.role || "write" });
    }
    return out;
  }
  setName(name, color) {
    const u = this.awareness.getLocalState().user || {};
    this.awareness.setLocalStateField("user", { ...u, name: name || u.name, color: color || u.color, colorLight: (color || u.color) + "33" });
  }
  /** Marks lines `from`–`to` (0-based, in the body) as being written in here, or nothing. */
  lock(from, to) {
    if (from == null) return this.awareness.setLocalStateField("lock", null);
    const pos = (line, end) => {
      const text = this.body.toString().split("\n");
      let off = 0;
      for (let i = 0; i < Math.min(line, text.length); i++) off += text[i].length + 1;
      if (end) off += (text[line] || "").length;
      return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(this.body, Math.min(off, this.body.length)));
    };
    this.awareness.setLocalStateField("lock", { from: pos(from, false), to: pos(to, true) });
  }
  /** A relative position from the awareness state as a line number in the body now. */
  lineOf(rel) {
    try {
      const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(rel), this.doc);
      if (!abs) return null;
      return this.body.toString().slice(0, abs.index).split("\n").length - 1;
    } catch { return null; }
  }
  /** [{name, color, from, to}] in body lines, for the parts others are writing in. */
  locks() {
    return this.others().filter((o) => o.lock).map((o) => ({ name: o.name, color: o.color, from: this.lineOf(o.lock.from), to: this.lineOf(o.lock.to) }))
      .filter((l) => l.from !== null && l.to !== null);
  }
  /** [{name, color, line}] where the others' cursors are in the text. */
  cursors() {
    return this.others().filter((o) => o.cursor && o.cursor.head).map((o) => ({ name: o.name, color: o.color, line: this.lineOf(o.cursor.head) })).filter((c) => c.line !== null);
  }

  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    try { removeAwarenessStates(this.awareness, [this.doc.clientID], "local"); this.sendAwareness(); } catch {}
    try { this.ws && this.ws.close(); } catch {}
    this.awareness.destroy();
  }
}
