/**
 * Generic contact-form-to-email backend, shared code deployed as one
 * separate Worker PER SITE (own Resend key scope, own destination address,
 * own rate limit) - mirrors the auth-worker pattern used for CMS logins.
 *
 * Field-agnostic by design: every site's contact form has different field
 * names, so this just formats whatever was submitted (except the honeypot)
 * into a readable email body instead of hardcoding a schema per site.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

const LABELS = {
  name: 'Name', email: 'E-Mail', phone: 'Telefon', telefon: 'Telefon',
  message: 'Nachricht', nachricht: 'Nachricht', notes: 'Anmerkungen',
  date: 'Datum', persons: 'Personen', event: 'Anlass', food: 'Speisen',
  boat: 'Boot', subject: 'Betreff', address: 'Adresse', type: 'Art des Anliegens',
  cms: 'CMS-Interesse',
  zimmer: 'Zimmer', anreise: 'Anreise', abreise: 'Abreise', naechte: 'Nächte',
  gaeste: 'Gäste', fruehstueck: 'Frühstück', voraussichtlicher_preis: 'Voraussichtlicher Preis',
};

function humanLabel(key) {
  return LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

/** Honeypot / meta fields that should never appear in the email body. */
const IGNORE_FIELDS = new Set(['website', 'consent', 'privacy', 'csrf']);

function buildEmailBody(fields, siteName) {
  const lines = [`Neue Anfrage über das Kontaktformular auf ${siteName}:`, ''];
  for (const [key, value] of Object.entries(fields)) {
    if (IGNORE_FIELDS.has(key) || !value) continue;
    lines.push(`${humanLabel(key)}: ${value}`);
  }
  return lines.join('\n');
}

export default {
  async fetch(request, env) {
    const { method } = request;

    if (method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    if (method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (env.RATE_LIMITER) {
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) {
        return json({ error: 'Zu viele Anfragen. Bitte kurz warten und erneut versuchen.' }, 429);
      }
    }

    let fields;
    try {
      const contentType = request.headers.get('Content-Type') || '';
      if (contentType.includes('application/json')) {
        fields = await request.json();
      } else {
        const form = await request.formData();
        fields = Object.fromEntries(form.entries());
      }
    } catch {
      return json({ error: 'Ungültige Anfrage.' }, 400);
    }

    // Honeypot: real users never fill this hidden field in. If it's
    // non-empty, silently pretend success so bots don't learn to adapt.
    if (fields.website) {
      return json({ ok: true });
    }

    if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) {
      return json({ error: 'Formular ist leer.' }, 400);
    }

    if (!env.RESEND_API_KEY || !env.TO_EMAIL) {
      return json({ error: 'Formular ist noch nicht vollständig eingerichtet.' }, 500);
    }

    const siteName = env.SITE_NAME || 'Ihrer Website';
    const submitterEmail = fields.email && /\S+@\S+\.\S+/.test(fields.email) ? fields.email : undefined;

    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.FROM_EMAIL || 'onboarding@resend.dev',
        to: env.TO_EMAIL,
        reply_to: submitterEmail,
        subject: `Neue Anfrage über ${siteName}${fields.name ? ` von ${fields.name}` : ''}`,
        text: buildEmailBody(fields, siteName),
      }),
    });

    if (!resendResponse.ok) {
      const errText = await resendResponse.text().catch(() => '');
      console.error('Resend error', resendResponse.status, errText);
      return json({ error: 'Die Nachricht konnte nicht gesendet werden. Bitte versuchen Sie es später erneut.' }, 502);
    }

    return json({ ok: true });
  },
};
