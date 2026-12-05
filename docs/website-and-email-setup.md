# PAL website and email: setup checklist

Plan: *PAL Opportunity Intelligence — Audit & Plan (v5.0)*, section 11.
Domain: **palagentic.com** (owned by Jonathan).

Outreach stays locked in PAL until step 6 is done.

Steps marked **(you)** need your own account, payment or a click only you can make. Claude does the rest.

---

## 1. Website pages (done)

- The pages are built from `scripts/build-website.mjs` with `npm run build:website`, which writes them to `site/`.
- Contact details come from `config/website.json`. A detail that is empty stays hidden. The site never shows an email address that bounces.
- There are no testimonials, logos, certifications, results or prices. Add them only once they're real.

## 2. Publish on Firebase Hosting (free)

1. **(you)** Say "deploy the website". Claude then runs:
   ```
   npm run build:website
   firebase deploy --only hosting --project gen-lang-client-0804349761
   ```
   This publishes the pages at `https://gen-lang-client-0804349761.web.app`. That's a public change, so it only happens when you ask.
2. **(you)** In the Firebase console, open **Hosting → Add custom domain** and add `palagentic.com`, then `www.palagentic.com`. Set `www` to redirect to the main domain.
3. Firebase then shows the exact DNS records to add: a **TXT** record for verification and **A** records for the address. Copy them exactly as shown. They aren't listed here because Firebase gives them per project.

## 3. DNS at your domain registrar

**(you)** Sign in where palagentic.com is registered and add:

| Type | Name | Value | Purpose |
|---|---|---|---|
| TXT | `@` | the verification value Firebase shows | proves you own the domain |
| A | `@` | the address(es) Firebase shows | website |
| CNAME or A | `www` | as Firebase shows | website (www) |

- HTTPS is set up automatically once these records are live, usually within a few hours and up to 24.
- Turn on **auto-renew** for the domain.

## 4. Google Workspace (paid: needs your approval)

- About US$7–8 per user per month for Business Starter. Prices vary by country, so check the price shown at checkout.
- One user, for example `jonathan@palagentic.com`. Add `hello@palagentic.com` as a free alias.
- **(you)** Sign up at workspace.google.com with the domain you own. Google asks for a TXT verification record; add it at the registrar.

## 5. Email records (after Workspace)

| Type | Name | Value |
|---|---|---|
| MX | `@` | `smtp.google.com`, priority 1 (use the value Workspace setup shows if it differs) |
| TXT (SPF) | `@` | `v=spf1 include:_spf.google.com ~all` |
| TXT (DKIM) | `google._domainkey` | the 2048-bit key from **Admin console → Apps → Gmail → Authenticate email** (generate it, publish it, then click **Start authentication**) |
| TXT (DMARC) | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@palagentic.com` |

- Keep only **one** SPF record. If the registrar already added one, edit it instead of adding a second.
- Make `dmarc@palagentic.com` an alias so the reports arrive.
- After 2–4 weeks of clean reports, change DMARC to `p=quarantine`.

## 6. Test, then switch PAL on

1. Send an email from Workspace to a Gmail inbox and an Outlook inbox.
2. In each one, open **Show original** (Gmail) or **View message details** (Outlook). SPF, DKIM and DMARC must all show **pass**.
3. Run a spam-score check, for example mail-tester.com, and aim for 9/10 or better.
4. Claude then:
   - sets `"email": "hello@palagentic.com"` in `config/website.json`, rebuilds the site, and deploys it again once you say so;
   - adds `PAL_WEBSITE_URL=https://palagentic.com` to `.env`. This unlocks **Copy**, **Open in email** and **I sent it** on the Outreach page.
5. Send normal email from the domain for **2–3 weeks** before cold outreach, as the plan says. Keep outreach manual and low-volume.

## Optional

- **WhatsApp Business number:** add it to `config/website.json` as `"whatsapp": "+256…"` once it's the business's own number.
- **Booking link:** add it as `booking_url` (for example a free Google Calendar booking page) and the site shows "Book a 20-minute call" as a direct link.
- **Contact form:** the site has none yet. PAL's database refuses all access from browsers by design. A form needs one of these:
  - a narrow, create-only database rule for enquiries, which is a security change for you to approve;
  - a small server function, which needs Firebase's paid Blaze plan.

  Until then, email and WhatsApp links are the contact route.
