# CMS-Login-Worker (eigenständig pro Website)

Ersetzt den GitHub-OAuth-Login von Sveltia CMS durch ein eigenes E-Mail/Passwort-Login
je Website — kein GitHub-Account für Kunden nötig, keine gemeinsame Anmeldung über
mehrere Websites hinweg.

## Wie es funktioniert

`worker.js` ist der gemeinsame Code, der als **drei separate Cloudflare Workers**
deployed ist (einer pro Website, eigene Secrets, eigene Rate-Limit-Zone):

- `cms-auth-metzgerei-hinderer`
- `cms-auth-schmalzried-heizung`
- `cms-auth-ebnisee`

Er imitiert exakt das Popup/postMessage-Protokoll, das Sveltia CMS von einem
GitHub-OAuth-Proxy erwartet (siehe github.com/sveltia/sveltia-cms-auth), zeigt
aber statt einer GitHub-Weiterleitung ein eigenes Login-Formular. Nach korrektem
Passwort liefert er einen vorab hinterlegten, auf **genau ein Repo** beschränkten
GitHub Fine-grained Personal Access Token direkt an die Sveltia-CMS-Oberfläche —
der Kunde sieht diesen Token nie.

Sicherheit:
- Passwort-Hash: PBKDF2-SHA256, 100.000 Iterationen (siehe `generate-credentials.js`)
- Rate-Limiting: Cloudflares native `ratelimits`-Bindung, 5 Versuche/60s pro IP
  (offiziell "best effort", keine harte Garantie — der eigentliche Schutz ist das
  16-stellige zufällige Passwort + der langsame PBKDF2-Hash)
- Jeder Worker hat sein eigenes GitHub-Token, beschränkt auf "Contents: Read and
  write" für genau ein Repository — ein kompromittiertes Passwort einer Website
  gibt keinen Zugriff auf die anderen.

## Ordnerstruktur

```
cms-auth-workers/
  worker.js                    ← gemeinsamer Code
  generate-credentials.js      ← erzeugt Passwort + PBKDF2-Hash
  metzgerei-hinderer/wrangler.toml
  schmalzried-heizung/wrangler.toml
  ebnisee/wrangler.toml
```

## Passwort ändern

```bash
node generate-credentials.js "NeuesPasswort123"
cd <site>/   # z.B. metzgerei-hinderer
echo -n "pbkdf2$...$...$..." | npx wrangler secret put AUTH_PASSWORD_HASH
```

Kein erneutes Deployment nötig, der Secret ist sofort aktiv.

## E-Mail-Adresse ändern (z.B. wenn der Kunde übernimmt)

```bash
cd <site>/
echo -n "kunde@example.de" | npx wrangler secret put AUTH_EMAIL
```

## GitHub-Token erneuern (falls abgelaufen)

Neuen Fine-grained PAT unter github.com/settings/personal-access-tokens/new
erstellen (Repository access: nur das eine Repo; Permissions → Contents:
Read and write), dann:

```bash
cd <site>/
echo -n "github_pat_..." | npx wrangler secret put GITHUB_TOKEN
```

## Neu deployen (nach Änderungen an `worker.js`)

```bash
cd <site>/
npx wrangler deploy
```

Muss für jede der drei Site-Ordner einzeln laufen.

## Zweiter Zugang / Gast (optional pro Site)

Zusätzlich zum Hauptzugang kann jeder Worker einen zweiten Login mit gleichen Rechten haben
(`AUTH_EMAIL_2` + `AUTH_PASSWORD_HASH_2`). Ohne diese Secrets ändert sich nichts.

```bash
node generate-credentials.js            # Passwort + Hash erzeugen
cd <site>/
printf '%s' "gast@example.de" | npx wrangler secret put AUTH_EMAIL_2
printf '%s' "pbkdf2$...$...$..." | npx wrangler secret put AUTH_PASSWORD_HASH_2
```

Aktiv bei: bauernhof-heidengraben (gast@hofladen-grabenstetten.de, seit 2026-10-15).
