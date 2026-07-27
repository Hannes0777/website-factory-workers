# Kontaktformular-Backend (E-Mail-Versand)

Ein gemeinsamer Worker-Code (`worker.js`), als **fünf separate Cloudflare Workers**
deployed - einer pro Website, eigener Rate-Limit, eigenes Ziel-Postfach:

- `contact-form-metzgerei-hinderer`
- `contact-form-schmalzried-heizung`
- `contact-form-ebnisee`
- `contact-form-albverein-steinenberg`
- `contact-form-webdesign-ehmann` (eigene Seite, kein Kunde - `TO_EMAIL` darf hier auf ehmann.hannes07@gmail.com bleiben)

Nimmt POST-Formulardaten entgegen (egal welche Feldnamen - jede Website hat ein
anderes Formular) und verschickt sie per [Resend](https://resend.com) als E-Mail.

## ⚠️ WICHTIG vor dem Verkauf/Übergabe an den Kunden

**Aktuell landen alle vier Formulare bei `ehmann.hannes07@gmail.com`** (Absicht -
die Websites sind noch nicht an die echten Firmen übergeben). Bevor eine Website
live an den echten Kunden geht, muss `TO_EMAIL` auf die echte Firmen-Adresse
umgestellt werden:

```bash
cd <site>/   # z.B. metzgerei-hinderer
echo -n "info@echte-firma.de" | npx wrangler secret put TO_EMAIL
```

Kein erneutes Deployment nötig, der Secret ist sofort aktiv.

## Absender-Adresse (FROM_EMAIL)

Aktuell `onboarding@resend.dev` (Resends Test-Absender). Resend erlaubt damit
**nur** den Versand an die eigene, bei Resend registrierte Adresse - für den
Versand an beliebige Zieladressen (also sobald `TO_EMAIL` auf eine echte
Kundenadresse zeigt) muss vorher eine eigene Domain bei Resend verifiziert
werden (DNS-Einträge, einmalig):

1. resend.com/domains → "Add Domain"
2. Angezeigte DNS-Einträge (TXT/MX/CNAME) beim Domain-Provider eintragen
3. Nach Verifizierung: `FROM_EMAIL` auf eine Adresse dieser Domain setzen, z.B.
   `kontakt@ihre-domain.de`

```bash
cd <site>/
echo -n "kontakt@ihre-domain.de" | npx wrangler secret put FROM_EMAIL
```

## Funktionsweise

- **Honeypot**: ein verstecktes Feld namens `website` (aktuell nur bei
  Ebnisee im Formular vorhanden) - füllt ein Bot es aus, wird die Anfrage
  still verworfen (Formular zeigt trotzdem "Erfolg" an, damit der Bot nichts
  lernt).
- **Rate-Limit**: max. 5 Anfragen/60s pro IP (Cloudflares native
  Rate-Limit-Bindung, "best effort" - siehe `cms-auth-workers/README.md` für
  die gleiche Einschränkung dort).
- **Reply-To**: die Antwort-Mail hat automatisch die Absender-E-Mail des
  Formulars als Reply-To - der Betreiber kann direkt auf die
  Benachrichtigungs-Mail antworten, um dem Kunden zu schreiben.
- Feldnamen sind generisch: das Worker-Skript formatiert einfach alle
  eingesendeten Formularfelder (außer dem Honeypot) in den E-Mail-Text.

## Neu deployen (nach Änderungen an `worker.js`)

```bash
cd <site>/
npx wrangler deploy
```

Muss für jeden der fünf Site-Ordner einzeln laufen.
