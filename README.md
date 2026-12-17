# playdesc

playdesc hjälper säljteam att hitta köpsignaler hos företag och agera på dem: signaler från CRM, webben och LinkedIn samlas i en Opportunity Desk, bedöms mot er idealkund (ICP) och kan följas upp med mejl, LinkedIn och ringlistor.

Den här versionen installerar du själv. **Allt blir ditt eget**: koden ligger i ditt GitHub-konto, appen körs i ditt Vercel-konto och data sparas i din egen Supabase-databas. Ingen annan har åtkomst.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FmaeNiklas%2Fplaydesc-install&project-name=playdesc&repository-name=playdesc&env=ENCRYPTION_KEY%2CCRON_SECRET%2CBOOTSTRAP_ADMIN_EMAIL%2CBOOTSTRAP_COMPANY_NAME%2CBOOTSTRAP_ADMIN_PASSWORD&envDescription=Tv%C3%A5%20slumpade%20hemligheter%2C%20din%20e-post%2C%20f%C3%B6retagets%20namn%20och%20ett%20startl%C3%B6senord.%20Se%20l%C3%A4nken%20f%C3%B6r%20f%C3%B6rklaring.&envLink=https%3A%2F%2Fgithub.com%2FmaeNiklas%2Fplaydesc-install%23steg-3-fyll-i-fem-uppgifter&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22supabase%22%2C%22productSlug%22%3A%22supabase%22%2C%22protocol%22%3A%22storage%22%7D%5D)

---

## Installation – ungefär 15 minuter

Du behöver inte kunna programmera. Du klickar, kopierar och klistrar in. Allt nedan går att göra på gratisplanerna.

### Steg 1: Skapa tre gratiskonton

Om du redan har kontona kan du hoppa över det här steget.

1. **GitHub** – <https://github.com/signup> (här sparas din kopia av koden)
2. **Vercel** – <https://vercel.com/signup>. Välj **Continue with GitHub**, så kopplas kontona ihop direkt.
3. **Supabase** – <https://supabase.com/dashboard/sign-up>. Välj gärna **Continue with GitHub**.

### Steg 2: Klicka på Deploy-knappen

Klicka på den svarta knappen **Deploy** högst upp på den här sidan. Vercel öppnas och guidar dig:

1. **Create Git Repository** – välj ditt GitHub-konto och klicka **Create**. Vercel gör en privat kopia av koden åt dig.
2. **Supabase** – klicka **Add** / **Create** för att skapa en ny databas.
   - Välj gratisplanen och en region nära dig (till exempel *Stockholm* eller *Frankfurt*).
   - Vercel kopplar då databasen till appen och fyller i alla Supabase-uppgifter automatiskt.
3. **Fyll i de fem uppgifterna** – se nästa steg.

### Steg 3: Fyll i fem uppgifter

| Fält | Vad du skriver |
|---|---|
| `ENCRYPTION_KEY` | Ett långt slumpvärde. Öppna <https://generate-secret.vercel.app/32> och kopiera texten. **Spara den på ett säkert ställe** – den får aldrig ändras. |
| `CRON_SECRET` | Ett annat slumpvärde. Ladda om samma sida och kopiera den nya texten. |
| `BOOTSTRAP_ADMIN_EMAIL` | Din e-postadress. Du blir administratör. |
| `BOOTSTRAP_COMPANY_NAME` | Företagets namn, till exempel `Acme AB`. |
| `BOOTSTRAP_ADMIN_PASSWORD` | Ett lösenord du vill logga in med första gången (minst 8 tecken). |

Klicka **Deploy**. Bygget tar 2–4 minuter. Under tiden installeras databasen och ditt administratörskonto skapas automatiskt.

### Steg 4: Öppna appen

När Vercel visar **Congratulations** klickar du på bilden av appen, eller på **Continue to Dashboard** och sedan **Visit**.

Appen öppnar **installationsguiden** (`/setup`). Den bockar av allt som är klart och förklarar vad som saknas. Gröna bockar på alla steg under *Required* betyder att appen fungerar.

Klicka **Open your workspace** och logga in med din e-post och lösenordet från steg 3.

### Steg 5: Ställ in inloggningsadresserna i Supabase (2 minuter)

Det här behövs för att återställning av lösenord och inloggning med Google eller Microsoft ska fungera.

1. Öppna <https://supabase.com/dashboard> och välj projektet som Vercel skapade.
2. Gå till **Authentication → URL Configuration**.
3. Ändra **Site URL** till din apps adress, till exempel `https://playdesc-xyz.vercel.app`.
4. Under **Redirect URLs**: klicka **Add URL** och skriv din adress följd av `/auth/callback`, till exempel `https://playdesc-xyz.vercel.app/auth/callback`.
5. Klicka **Save**.

Installationsguiden i appen visar exakt vilka adresser du ska skriva.

### Steg 6: Ta bort startlösenordet

När du har loggat in en gång:

1. Gå till Vercel → ditt projekt → **Settings → Environment Variables**.
2. Ta bort `BOOTSTRAP_ADMIN_PASSWORD`.

Byt sedan lösenord inne i appen om du vill.

**Klart!** Bjud in kollegor under **Settings → Users** och koppla era verktyg under **Settings → Integrations**.

---

## Koppla integrationer

De flesta kopplingar görs **inne i appen** under **Settings → Integrations**. Du klistrar in en API-nyckel från respektive tjänst. Nycklarna sparas krypterade i din databas.

| Tjänst | Används till |
|---|---|
| HubSpot eller Attio | Hämta bolag och kontakter från ert CRM |
| Anthropic (Claude) eller OpenAI | AI-bedömningar, mejlutkast, Signal Sourcing |
| Clay | Hitta e-post, LinkedIn och personer |
| LinkupAPI | LinkedIn-utskick |
| Slack | Skicka nya signaler till en kanal (Incoming Webhook) |

Några kopplingar kräver inställningar i Vercel i stället. Lägg till dem under **Settings → Environment Variables** och klicka sedan **Redeploy**. Förklaringar finns i [`.env.example`](.env.example).

- **Skicka mejl från Gmail:** `GOOGLE_OAUTH_CLIENT_ID` och `GOOGLE_OAUTH_CLIENT_SECRET`
- **Skicka mejl från Microsoft 365:** `MICROSOFT_OAUTH_CLIENT_ID` och `MICROSOFT_OAUTH_CLIENT_SECRET`
- **Gemensam AI-nyckel:** `ANTHROPIC_API_KEY`
- **Integritetspolicyn:** `PRIVACY_CONTROLLER_NAME` och `PRIVACY_CONTROLLER_EMAIL` sätter ditt företags namn och e-post i `/privacy`.

**Logga in med Google eller Microsoft (valfritt):**

1. Slå på leverantören i Supabase → **Authentication → Sign In / Providers**.
2. Ange `https://<ditt-projekt>.supabase.co/auth/v1/callback` som callback-adress hos Google eller Microsoft.

---

## Schemalagda jobb

Appen kör fyra jobb automatiskt:

- skicka schemalagda mejl
- synka CRM
- Signal Sourcing
- Slack-notiser

På **Vercels gratisplan** körs varje jobb **en gång per dygn**. Det räcker för att komma igång.

Om du vill att jobben ska köras oftare finns två sätt:

- **Gratis med GitHub Actions** (var 15:e minut):
  1. GitHub → ditt repo → **Settings → Secrets and variables → Actions → New repository secret**. Lägg till:
     - `APP_URL` = din apps adress
     - `CRON_SECRET` = samma värde som i Vercel
  2. Vercel → **Settings → Environment Variables**: lägg till `CRON_SCHEDULE` = `frequent` och gör **Redeploy**.
  3. GitHub → **Actions** → aktivera arbetsflöden om GitHub frågar.
- **Vercel Pro:**
  1. Byt innehållet i `vercel.json` mot innehållet i `vercel.pro.json`.
  2. Sätt `CRON_SCHEDULE=frequent`.

---

## Uppdateringar och databasen

- **Databasen installeras och uppdateras automatiskt** vid varje deploy. Bygget kör filerna i `supabase/migrations` som inte har körts tidigare.
- Om du får en ny version av koden: ersätt filerna i ditt GitHub-repo. Vercel bygger om, och databasen uppdateras.
- **Ingen data följer med** från någon annan installation. Databasen startar tom, med bara din arbetsyta och ditt administratörskonto.
- Appen använder varken Supabase Storage eller Edge Functions. Uppladdade dokument sparas i databasen.

---

## Felsökning

| Problem | Lösning |
|---|---|
| `/setup` visar *Supabase connected* i rött | Vercel → projektet → **Storage** → koppla Supabase-databasen till projektet → **Redeploy**. |
| *Database installed* i rött | Kontrollera att `POSTGRES_URL_NON_POOLING` finns i Vercel och gör **Redeploy**. Läs raderna som börjar med `[migrate]` i bygget (Deployments → välj senaste → **Building**). |
| Det går inte att logga in | Kontrollera att `BOOTSTRAP_ADMIN_EMAIL` och `BOOTSTRAP_ADMIN_PASSWORD` var ifyllda vid första bygget. Du kan också skapa användaren i Supabase → **Authentication → Users → Add user** (bocka i *Auto confirm*) med samma e-post. |
| *This account has not been invited* | E-posten är inte inbjuden. En administratör lägger till den under **Settings → Users**. |
| Sparade API-nycklar fungerar inte längre | `ENCRYPTION_KEY` har ändrats. Sätt tillbaka det gamla värdet eller spara om nycklarna i appen. |

---

## Köra lokalt (för utvecklare)

```bash
cp .env.example .env.local   # fyll i värdena
npm install
npm run build                # kör även databasmigreringarna
npm run dev
```

Kräver Node.js 20 eller senare.

---

## Licens

Se [LICENSE](LICENSE).
