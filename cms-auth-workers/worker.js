/**
 * Self-hosted email/password login for Sveltia CMS, replacing GitHub OAuth.
 *
 * Protocol note: this deliberately mirrors the exact popup/postMessage handshake
 * used by github.com/sveltia/sveltia-cms-auth (the "authorizing:<provider>" /
 * "authorization:<provider>:<state>:<json>" messages) so Sveltia CMS's frontend
 * can't tell the difference - it just needs *a* valid GitHub token at the end.
 * Only the identity check changes: instead of redirecting to github.com's OAuth
 * consent screen, this serves its own login form and checks it against a
 * pre-configured single email/password pair, then hands back a pre-issued
 * GitHub fine-grained PAT (scoped to exactly one repo) that lives only as a
 * Worker secret, never seen by the customer.
 *
 * Deploy one instance of this PER SITE (separate `wrangler.toml`, separate KV
 * namespace, separate secrets) - a leaked/guessed password on one site must
 * never grant access to another site's repo.
 */

const PROVIDER = 'github';

/** @param {string} s */
const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Same-shape response as the reference sveltia-cms-auth worker: an HTML page
 * that completes the popup/opener postMessage handshake.
 */
function outputHTML({ token, error, errorCode }) {
  const state = error ? 'error' : 'success';
  const content = error ? { provider: PROVIDER, error, errorCode } : { provider: PROVIDER, token };

  return new Response(
    `<!doctype html><html><body><script>
      (() => {
        window.addEventListener('message', ({ data, origin }) => {
          if (data === 'authorizing:${PROVIDER}') {
            window.opener?.postMessage(
              'authorization:${PROVIDER}:${state}:${JSON.stringify(content)}',
              origin
            );
          }
        });
        window.opener?.postMessage('authorizing:${PROVIDER}', '*');
      })();
    </script></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html;charset=UTF-8',
        'Set-Cookie': 'csrf-token=deleted; HttpOnly; Max-Age=0; Path=/; SameSite=Lax; Secure',
      },
    },
  );
}

function loginPage({ siteName, csrfToken, error }) {
  return new Response(
    `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Anmelden – ${escapeHtml(siteName)} CMS</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; background: #f5f2eb; display: flex; min-height: 100vh;
         align-items: center; justify-content: center; margin: 0; }
  form { background: #fff; padding: 2.25rem; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,0.12);
         width: 100%; max-width: 340px; }
  h1 { font-size: 1.15rem; margin: 0 0 1.25rem; color: #1a2910; }
  label { display: block; font-size: 0.85rem; font-weight: 600; color: #4e6040; margin-bottom: 0.3rem; }
  input { width: 100%; box-sizing: border-box; padding: 0.6rem 0.75rem; margin-bottom: 1rem;
          border: 1.5px solid #d4ccba; border-radius: 6px; font-size: 0.95rem; }
  button { width: 100%; padding: 0.7rem; background: #2a5c27; color: #fff; border: none;
           border-radius: 6px; font-weight: 600; font-size: 0.95rem; cursor: pointer; }
  button:hover { background: #1a3d18; }
  .error { background: #fdecea; color: #a23b2e; padding: 0.6rem 0.8rem; border-radius: 6px;
           font-size: 0.85rem; margin-bottom: 1rem; }
</style></head>
<body>
  <form method="POST" action="/auth">
    <h1>${escapeHtml(siteName)} – Inhalte bearbeiten</h1>
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
    <input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}">
    <label for="email">E-Mail</label>
    <input type="email" id="email" name="email" required autocomplete="username">
    <label for="password">Passwort</label>
    <input type="password" id="password" name="password" required autocomplete="current-password">
    <button type="submit">Anmelden</button>
  </form>
</body></html>`,
    {
      headers: {
        'Content-Type': 'text/html;charset=UTF-8',
        'Set-Cookie': `csrf-token=${csrfToken}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax; Secure`,
      },
    },
  );
}

/** PBKDF2-SHA256 verification. Stored format: pbkdf2$<iterations>$<saltB64>$<hashB64> */
async function verifyPassword(password, stored) {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = parseInt(parts[1], 10);
  const salt = Uint8Array.from(atob(parts[2]), (c) => c.charCodeAt(0));
  const expected = parts[3];

  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, keyMaterial, 256);
  const actual = btoa(String.fromCharCode(...new Uint8Array(bits)));

  // Constant-time-ish compare (both are fixed-length base64 of a 32-byte digest)
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const { method } = request;
    const { pathname } = new URL(request.url);
    const siteName = env.SITE_NAME || 'CMS';
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

    if (method === 'GET' && pathname === '/auth') {
      const csrfToken = crypto.randomUUID().replaceAll('-', '');
      return loginPage({ siteName, csrfToken });
    }

    if (method === 'POST' && pathname === '/auth') {
      const form = await request.formData();
      const email = (form.get('email') || '').toString().trim().toLowerCase();
      const password = (form.get('password') || '').toString();
      const csrf = (form.get('csrf') || '').toString();

      const cookieCsrf = request.headers.get('Cookie')?.match(/\bcsrf-token=([0-9a-f]{32})\b/)?.[1];
      const freshCsrf = crypto.randomUUID().replaceAll('-', '');

      if (!cookieCsrf || cookieCsrf !== csrf) {
        return loginPage({ siteName, csrfToken: freshCsrf, error: 'Sitzung abgelaufen, bitte erneut versuchen.' });
      }

      // Cloudflare's native per-location rate limiter (GA) - max N login attempts
      // per IP per window, checked before touching the password at all. Note: this
      // is explicitly "best effort" per Cloudflare's own docs, not a hard guarantee -
      // the real brute-force defense here is the high-entropy random password plus
      // PBKDF2's deliberate per-guess cost, this is just a cheap extra layer.
      const { success: withinLimit } = await env.RATE_LIMITER.limit({ key: ip });
      if (!withinLimit) {
        return loginPage({
          siteName,
          csrfToken: freshCsrf,
          error: 'Zu viele Anmeldeversuche. Bitte kurz warten und erneut versuchen.',
        });
      }

      // Hauptzugang (AUTH_EMAIL) plus optionaler zweiter Zugang/Gast (AUTH_EMAIL_2),
      // beide mit eigenem Passwort-Hash und gleichen Rechten.
      const accounts = [
        { email: env.AUTH_EMAIL, hash: env.AUTH_PASSWORD_HASH },
        { email: env.AUTH_EMAIL_2, hash: env.AUTH_PASSWORD_HASH_2 },
      ];
      const account = accounts.find((a) => a.email && a.hash && email === a.email.trim().toLowerCase());
      const emailOk = !!account;
      const passwordOk = account ? await verifyPassword(password, account.hash) : false;

      if (!emailOk || !passwordOk) {
        return loginPage({ siteName, csrfToken: freshCsrf, error: 'E-Mail oder Passwort ist falsch.' });
      }

      if (!env.GITHUB_TOKEN) {
        return outputHTML({ error: 'CMS ist noch nicht vollständig eingerichtet (kein GitHub-Token hinterlegt).', errorCode: 'MISCONFIGURED_CLIENT' });
      }

      return outputHTML({ token: env.GITHUB_TOKEN });
    }

    return new Response('Not found', { status: 404 });
  },
};
