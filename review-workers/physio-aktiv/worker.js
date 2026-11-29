// Liefert Sternedurchschnitt und Anzahl der Google-Bewertungen für Physio-Aktiv.
// Ruft die Places API (New) serverseitig auf, der API-Schlüssel bleibt im Worker (Secret GOOGLE_API_KEY).
// Antwort: { rating, count, reviews[], source, fetchedAt }. reviews: bis zu 5 Google-Bewertungen, unverändert.

const json = (obj, status, headers) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || '',
      Vary: 'Origin',
    };

    if (req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' },
      });
    }
    if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405, cors);

    if (env.RATE_LIMITER) {
      const ip = req.headers.get('CF-Connecting-IP') || 'anon';
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) return json({ error: 'too many requests' }, 429, cors);
    }

    if (!env.GOOGLE_API_KEY || !env.PLACE_ID) return json({ error: 'not configured' }, 503, cors);

    // Nur kurz zwischenspeichern (Googles Bedingungen schränken längeres Speichern ein).
    const ttl = Number(env.CACHE_SECONDS || 300);
    const cache = caches.default;
    const cacheKey = new Request(`https://reviews.cache.invalid/v2/${env.PLACE_ID}`);
    const hit = await cache.match(cacheKey);
    if (hit) return json(await hit.json(), 200, { ...cors, 'Cache-Control': `public, max-age=${ttl}` });

    const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(env.PLACE_ID)}?languageCode=de`;
    const r = await fetch(url, {
      // trim + Anführungszeichen entfernen: schützt vor versehentlich mitgespeicherten Zeichen im Secret
      headers: { 'X-Goog-Api-Key': String(env.GOOGLE_API_KEY).trim().replace(/^["']+|["']+$/g, ''), 'X-Goog-FieldMask': 'rating,userRatingCount,reviews' },
    });
    if (!r.ok) {
      let detail = '';
      try {
        const e = await r.json();
        detail = String((e.error && (e.error.message || e.error.status)) || '').slice(0, 200);
      } catch (_) {}
      return json({ error: 'upstream', status: r.status, detail }, 502, cors);
    }

    const d = await r.json();
    const out = {
      rating: typeof d.rating === 'number' ? d.rating : null,
      count: typeof d.userRatingCount === 'number' ? d.userRatingCount : null,
      reviews: (Array.isArray(d.reviews) ? d.reviews : [])
        .map((v) => ({
          author: (v.authorAttribution && v.authorAttribution.displayName) || '',
          url: (v.authorAttribution && v.authorAttribution.uri) || '',
          rating: typeof v.rating === 'number' ? v.rating : null,
          // Originaltext (nicht übersetzt, nicht verändert), Google verlangt unveränderte Wiedergabe
          text: ((v.originalText && v.originalText.text) || (v.text && v.text.text) || '').trim(),
          when: v.relativePublishTimeDescription || '',
        }))
        .filter((v) => v.text),
      source: 'google',
      fetchedAt: new Date().toISOString(),
    };
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` } })
    );
    return json(out, 200, { ...cors, 'Cache-Control': `public, max-age=${ttl}` });
  },
};
