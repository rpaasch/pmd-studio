# PMD Studio live

Cloudflare Worker with one Durable Object (`Room`) per shared document. It
passes encrypted messages between the people in a room and keeps them for
those who come later. It cannot read them: the key is in the part of the link
after `#`, which browsers never send.

- `GET /room/<id>` (WebSocket): `hello` → `init` with the stored updates; `u`
  (an update, writers only), `a` (presence, not stored), `snap` (a writer's
  snapshot that replaces the log).
- Writing needs the write token from the edit link; the room keeps its SHA-256.
- A room is deleted 30 days after the last change (a Durable Object alarm).

Deploy: `npx wrangler deploy` (the live address is in `pmd-studio/src/live.js`).
