// Per-user response cache: repeated page loads / refreshes do not read Firestore again.
const cache = new Map();   // "uid|url" -> { at, body }
export function readCache(ttlMs) {
  return (req, res, next) => {
    const key = `${req.uid}|${req.originalUrl}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return res.json(hit.body);
    const send = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 400 && body?.success !== false) {
        if (cache.size > 3000) cache.clear();
        cache.set(key, { at: Date.now(), body });
        return send(body);
      }
      return hit ? (res.status(200), send(hit.body)) : send(body);   // quota error: show the older copy
    };
    next();
  };
}
// after any change by this user, forget their cached pages
export function dropOnWrite(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') res.on('finish', () => { for (const k of cache.keys()) if (k.startsWith(req.uid + '|')) cache.delete(k); });
  next();
}
