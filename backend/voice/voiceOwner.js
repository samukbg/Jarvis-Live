// Which device Jarvis is heard on: the one you are talking from (the client that last turned its mic
// on), not every client — talking from the watch made the phone answer too.
//
// A phone that loses its network and reconnects keeps its mic on without saying so again, and its old
// connection can look open for minutes: Jarvis's text reached the phone (it goes to every client) and
// his voice went to the dead connection. So the mic audio itself moves the voice to the new connection,
// and a client that stopped answering pings doesn't keep it.

const OPEN = 1;
/** A socket not heard from for this long (server.js pings every PING_MS) is gone, whatever it looks like. */
const ALIVE_MS = 25_000;
export const PING_MS = 10_000;
/** The same kind of device, on a new connection: the old one has sent no mic audio for this long. */
const QUIET_MS = 1_500;

export function createVoiceOwner({ clients, now = Date.now }) {
  let owner = null;
  let audioAt = 0;
  // Only those that have answered a ping: a watch (HTTP) isn't pinged, and a network may swallow pings.
  const seenAt = new WeakMap();
  const here = (c) => !!c && c.readyState === OPEN && !(seenAt.has(c) && now() - seenAt.get(c) > ALIVE_MS);
  const take = (c) => { owner = c; audioAt = now(); };

  return {
    get: () => owner,
    /** Its mic was turned on, or it asked something. */
    take,
    release: (c) => { if (owner === c) owner = null; },
    /** It answered a ping. */
    pong: (c) => { seenAt.set(c, now()); },
    /** It sent something. */
    seen: (c) => { if (seenAt.has(c)) seenAt.set(c, now()); },
    /** Mic audio came from it. True when that makes it the device you're talking from. */
    heard(c) {
      if (c === owner) { audioAt = now(); return false; }
      const reconnected = here(owner) && !!c.jarvisDevice && c.jarvisDevice === owner.jarvisDevice && now() - audioAt >= QUIET_MS;
      if (here(owner) && !reconnected) return false;
      take(c);
      return true;
    },
    targets: () => (here(owner) ? [owner] : [...clients]),
  };
}
