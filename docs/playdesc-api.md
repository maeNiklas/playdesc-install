# playdesc API – koppla ert eget system

Den här dokumentationen beskriver hur ert eget system (CRM, affärssystem, datalager, intern applikation m.m.)
skickar **bolag, kontakter, signaler och aktiviteter** till playdesc.

playdesc är ett säljverktyg som visar vilka bolag säljarna bör kontakta just nu (”signaler”) och hjälper dem att
agera. Genom API:t håller ni playdesc uppdaterat med er egen data och ser till att säljarnas aktiviteter i andra
system (mejl, samtal, möten) syns i playdesc.

---

## 1. Översikt

| | |
|---|---|
| **Bas-URL** | `{{BASE_URL}}/api/v1` |
| **Format** | JSON (`Content-Type: application/json`), UTF-8 |
| **Autentisering** | `Authorization: Bearer <API-nyckel>` (alternativt headern `x-api-key: <API-nyckel>`) |
| **Metod** | `POST` för att skicka data, `GET /ping` för att testa nyckeln |
| **Batch** | Varje anrop kan innehålla en post, en lista, eller `{ "<resurs>": [ … ] }` |
| **Idempotens** | Alla anrop är *upsert* – samma data kan skickas om hur många gånger som helst |

| Endpoint | Vad den gör | Max poster per anrop |
|---|---|---|
| `GET /ping` | Testar API-nyckeln | – |
| `POST /companies` | Skapar/uppdaterar bolag (valfritt med kontakter) | 500 |
| `POST /contacts` | Skapar/uppdaterar kontaktpersoner | 1 000 |
| `POST /signals` | Skapar/uppdaterar signaler (händelser som ska synas för säljarna) | 200 |
| `POST /activities` | Loggar aktiviteter (mejl, samtal, möten …) och kan markera signaler som hanterade | 500 |

---

## 2. API-nyckel

En administratör i playdesc skapar nyckeln under **Settings → Own systems (API) → Create API key**.

- Skapa **en nyckel per system** och namnge den efter systemet (t.ex. ”Vårt CRM”).
- Nyckeln börjar med `pdk_` och **visas bara en gång** – spara den i ert system för hemligheter.
- Nyckeln är knuten till ett konto (kund) i playdesc. All data som skickas med den hamnar hos det kontot.
- Nyckeln kan dras tillbaka (*Revoke*) när som helst – då slutar den fungera direkt.
- Behandla nyckeln som ett lösenord: skicka den aldrig i URL:er, loggar eller till webbläsare.

### Källa och era egna id:n
Varje nyckel har ett **källa-id** (`source`, visas i playdesc, t.ex. `vart-crm`). Alla `id`-fält ni skickar är
**ert systems egna id:n** och sparas tillsammans med källan. Det betyder att:

- samma post känns igen vid nästa anrop även om namn, domän eller e-post ändras,
- två olika system kan använda samma id-nummer utan att krocka.

Skicka därför alltid med `id` när ni har ett stabilt id i ert system.

---

## 3. Testa nyckeln

```bash
curl {{BASE_URL}}/api/v1/ping \
  -H "Authorization: Bearer $PLAYDESC_KEY"
```

Svar `200`:
```json
{ "ok": true, "account": "Ert bolag", "key": "Vårt CRM", "source": "vart-crm" }
```

---

## 4. Bolag – `POST /companies`

| Fält | Typ | Beskrivning |
|---|---|---|
| `id` | string | Bolagets id i ert system. **Rekommenderas.** |
| `name` | string | Bolagsnamn. **Krävs** när bolaget skapas. |
| `domain` | string | Webbdomän, t.ex. `acme.se` (`https://www.` tas bort automatiskt). |
| `country` | string | Land, t.ex. `Sweden`. |
| `description` | string | Kort beskrivning av verksamheten. |
| `industry` | string | Bransch. |
| `employees` | integer | Antal anställda. |
| `linkedin_url` | string | Bolagets LinkedIn-sida. |
| `owner_email` | string | E-post till ansvarig säljare. |
| `contacts` | array | Valfritt: kontaktpersoner (fält enligt avsnitt 5, utan bolagsfält). Max 200. |

**Matchning:** 1) ert `id` → 2) `domain` → 3) `name` (endast om varken id eller domän finns).
Ett bolag som redan finns i playdesc (t.ex. från en signal) kopplas därmed ihop via domänen.

Fält som **utelämnas** lämnas orörda. Fält som skickas som `null` eller `""` töms.

```bash
curl -X POST {{BASE_URL}}/api/v1/companies \
  -H "Authorization: Bearer $PLAYDESC_KEY" -H "Content-Type: application/json" \
  -d '[{
    "id": "C-1042",
    "name": "Acme AB",
    "domain": "acme.se",
    "country": "Sweden",
    "industry": "Retail",
    "employees": 250,
    "owner_email": "anna@foretaget.se",
    "contacts": [
      { "id": "P-88", "full_name": "Eva Svensson", "title": "CFO", "email": "eva@acme.se", "mobile": "+46701234567" }
    ]
  }]'
```

---

## 5. Kontakter – `POST /contacts`

| Fält | Typ | Beskrivning |
|---|---|---|
| `id` | string | Kontaktens id i ert system. **Rekommenderas.** |
| `company_id` | string | Bolagets id i ert system (bolaget ska ha skickats först). |
| `company_domain` | string | Alternativ: bolagets domän. |
| `company_name` | string | Alternativ: bolagets namn. |
| `full_name` | string | Fullständigt namn – eller `first_name` + `last_name`. **Krävs** när kontakten skapas. |
| `title` | string | Roll/titel. |
| `email` | string | E-post. Används även för matchning. |
| `mobile` / `phone` | string | Telefonnummer (`mobile` prioriteras). |
| `linkedin_url` | string | LinkedIn-profil. |

**Matchning:** 1) ert `id` → 2) `email` → 3) namn inom bolaget. Byter en person bolag flyttas kontakten.

```bash
curl -X POST {{BASE_URL}}/api/v1/contacts \
  -H "Authorization: Bearer $PLAYDESC_KEY" -H "Content-Type: application/json" \
  -d '[{ "id": "P-91", "company_id": "C-1042", "full_name": "Johan Berg", "title": "Head of Finance", "email": "johan@acme.se" }]'
```

---

## 6. Signaler – `POST /signals`

> Signaler som skapar ett nytt bolag eller en ny person, eller som bara matchas på namn, hamnar i playdesc under
> **Incoming signals → Needs review** där de kan godkännas eller rättas (inställbart under Settings → Signal intake).

En **signal** är en händelse som ger säljaren anledning att höra av sig nu – t.ex. en investering, en ny chef,
rekryteringar, en expansion eller ett avtal som löper ut. Signaler visas i playdesc *Opportunity Desk*, poängsätts och
bolaget får automatiskt en ICP-bedömning (hur väl det passar som kund).

| Fält | Typ | Beskrivning |
|---|---|---|
| `id` | string | Signalens id i ert system. Rekommenderas – då uppdateras signalen i stället för att dubbleras. |
| `title` | string | **Krävs.** Kort rubrik, t.ex. ”Acme tar in 50 MSEK”. |
| `type` | string | `funding`, `hiring`, `leadership_change`, `expansion`, `acquisition`, `product_launch`, `news`, `crm_activity`, `web_visit`, `research_insight` eller `other`. Utelämnas den gissas typen från rubriken. |
| `about` | string | Vad signalen gäller: `company` (bolaget) eller `contact` (en person – skicka då `contact`). Utelämnas: ledningsbyten gäller personen, allt annat bolaget. |
| `summary` | string | Beskrivning/bakgrund (upp till 20 000 tecken). Radbrytningar, rader som börjar med `- `, `**fetstil**` och länkar formateras i playdesc. |
| `details` | object/array | Valfri strukturerad information (t.ex. `{ "amount": "50 MSEK", "investors": ["X", "Y"] }`). Visas som snygga fält på signalen. |
| `url` | string | Länk till källan. |
| `date` | string | När händelsen inträffade (ISO 8601, t.ex. `2026-11-20` eller `2026-11-20T09:30:00Z`). Standard: nu. |
| `relevance` | string | `strong`, `medium` eller `weak` – hur stark signalen är. |
| `company` | object | **Krävs** (eller fälten nedan) – utom för en personsignal där `contact.email`/`contact.linkedin_url` matchar en person playdesc redan känner till. `{ "id", "domain", "name", … }` – samma fält som i avsnitt 4. Bolaget matchas på id, domän och sedan exakt namn (bara mot bolag utan domän eller med samma domän); finns det inte skapas det. |
| `company_id` / `company_domain` / `company_name` | string | Platt alternativ till `company`. |
| `contact` | object | Valfritt: personen signalen gäller, `{ "id", "email", "linkedin_url", "full_name", "title", … }`. Personen matchas på id, e-post, LinkedIn-URL och sist namn – men namn bara på samma bolag. |
| `contact_id` / `contact_email` | string | Platt alternativ till `contact`. |

```bash
curl -X POST {{BASE_URL}}/api/v1/signals \
  -H "Authorization: Bearer $PLAYDESC_KEY" -H "Content-Type: application/json" \
  -d '[{
    "id": "S-5001",
    "type": "leadership_change",
    "title": "Acme anställer ny CFO",
    "summary": "Eva Svensson tillträder som CFO 1 januari och ska modernisera ekonomifunktionen.",
    "url": "https://www.acme.se/press/ny-cfo",
    "date": "2026-11-20",
    "relevance": "strong",
    "company": { "id": "C-1042", "name": "Acme AB", "domain": "acme.se" },
    "contact": { "id": "P-88", "full_name": "Eva Svensson", "title": "CFO", "email": "eva@acme.se" }
  }]'
```

Utan `id` känns dubbletter igen på bolag + länk (`url`), eller bolag + typ + rubrik + datum.

---

## 7. Aktiviteter – `POST /activities`

Loggar vad som hänt i era system – mejl, samtal, möten, LinkedIn-kontakter, anteckningar – så att säljarna ser hela
bilden i playdesc. En aktivitet kan också **markera signaler som hanterade**.

| Fält | Typ | Beskrivning |
|---|---|---|
| `id` | string | Aktivitetens id i ert system. Rekommenderas (uppdatering i stället för dubblett). |
| `type` | string | **Krävs.** `email`, `call`, `meeting`, `linkedin`, `note`, `task` eller `other`. |
| `direction` | string | `outbound` (vi kontaktade dem) eller `inbound` (de kontaktade oss). |
| `subject` | string | Rubrik, t.ex. mejlets ämnesrad eller ”Uppföljningssamtal”. |
| `note` | string | Anteckning/sammanfattning. |
| `outcome` | string | Utfall i fri text, t.ex. ”Bokat möte”, ”Ej intresserad”. |
| `actor` | string | Vem som utförde aktiviteten (namn eller e-post). |
| `date` | string | När den skedde (ISO 8601). Standard: nu. |
| `company` / `company_id` / `company_domain` / `company_name` | | Bolaget (krävs om ingen signal anges). |
| `contact` / `contact_id` / `contact_email` | | Kontaktpersonen (valfritt). |
| `signal_id` | string | Ert id för en signal ni tidigare skickat – kopplar aktiviteten till den. |
| `playdesc_signal_id` | string | Alternativt playdesc:s eget signal-id. |
| `signal_status` | string | Sätt signalens status uttryckligen: `new`, `emailed`, `called`, `snoozed` (7 dagar) eller `dismissed`. |
| `handle_open_signals` | boolean | `true` = markera **alla öppna signaler på bolaget** som hanterade (mejl/LinkedIn → `emailed`, samtal/möte → `called`). |

**Automatik:** är aktiviteten kopplad till en signal (`signal_id`/`playdesc_signal_id`) uppdateras signalens status
automatiskt: `email`/`linkedin` → *Emailed*, `call`/`meeting` → *Called*. Övriga typer ändrar ingen status om ni inte
anger `signal_status`.

```bash
curl -X POST {{BASE_URL}}/api/v1/activities \
  -H "Authorization: Bearer $PLAYDESC_KEY" -H "Content-Type: application/json" \
  -d '[{
    "id": "A-777",
    "type": "call",
    "direction": "outbound",
    "subject": "Första samtal med ny CFO",
    "note": "Intresserad, vill ha demo i januari.",
    "outcome": "Bokat möte",
    "actor": "anna@foretaget.se",
    "date": "2026-11-24T10:15:00+01:00",
    "company": { "id": "C-1042" },
    "contact": { "id": "P-88" },
    "signal_id": "S-5001"
  }]'
```

---

## 8. Svar och felhantering

Alla POST-anrop svarar med en sammanställning och ett resultat **per post, i samma ordning som ni skickade**:

```json
{
  "source": "vart-crm",
  "received": 2, "created": 1, "updated": 1, "duplicates": 0, "errors": 0,
  "results": [
    { "id": "C-1042", "status": "updated", "playdesc_id": "6f1c…" },
    { "id": "C-2001", "status": "created", "playdesc_id": "a93e…" }
  ]
}
```

`status` per post: `created`, `updated`, `duplicate` (signal fanns redan) eller `error` (med fältet `error`).

| HTTP-kod | Betydelse |
|---|---|
| `200` | Klart. Kontrollera `errors` och `results[].status` – enskilda poster kan misslyckas utan att hela anropet gör det. |
| `400` | Ogiltig JSON. |
| `401` | Saknad, felaktig eller återkallad API-nyckel. |
| `413` | För många poster i ett anrop – dela upp i mindre batcher. |
| `422` | Alla poster i anropet misslyckades (se `results[].error`). |
| `5xx` | Tillfälligt fel – försök igen med exponentiell backoff. Anropen är idempotenta. |

Vanliga fel per post: `name is required when creating a new company`, `another company already has this domain`,
`company not found – send the company first`, `signal not found`.

---

## 9. Rekommenderat flöde

1. **Testa nyckeln** med `GET /ping`.
2. **Första synken:** skicka alla relevanta bolag (`/companies`, batcher om 500), därefter kontakter (`/contacts`, batcher om 1 000).
3. **Löpande:**
   - skicka bolag/kontakter när de skapas eller ändras (eller en gång per natt för allt som ändrats),
   - skicka **signaler** när något händer som säljarna bör agera på,
   - skicka **aktiviteter** när mejl, samtal och möten registreras – gärna med `signal_id` så att signalen markeras som hanterad.
4. Skicka alltid era egna `id`.
5. Vid nätverksfel eller `5xx`: försök igen. Max ca 10 anrop per sekund per nyckel rekommenderas.

---

## 10. Säkerhet och data

- All trafik går över HTTPS. Nyckeln skickas i en header, aldrig i URL:en.
- Varje nyckel ger bara åtkomst till ett konto och kan bara **skicka in** data – den kan inte läsa ut data från playdesc.
- Nycklar lagras endast som hash i playdesc och kan återkallas när som helst.
- Personuppgifter (namn, e-post, telefon, LinkedIn) behandlas enligt playdesc integritetspolicy: {{BASE_URL}}/privacy

## 11. Kontakt

Frågor om API:t eller nycklar: kontakta er administratör i playdesc. Den här dokumentationen finns alltid i senaste version på {{BASE_URL}}/api/v1/docs
