# Bolt for Business — Invoice Exporter (Firefox)

Adds an **"⬇ Export all invoices"** button to the Bolt for Business *Rides* page that
downloads every ride invoice PDF and bundles them into a single `bolt-invoices.zip`
— no clicking each ride one by one.

## What it does

1. Auto-scrolls the rides list so every lazy-loaded row is present.
2. Collects every invoice PDF link on the page.
3. Fetches each PDF in the background (bypasses CORS via extension host permissions).
4. Packs them all into one ZIP and prompts you to save it.

Files inside the ZIP are named like:
`2025-09-18_0844_1733379-SK1125-10142.pdf`  (date_time_invoiceId)

Rows without an invoice (e.g. a *Refunded* ride) are skipped.

## Install (temporary — easiest)

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Select the `manifest.json` file inside this folder.
4. Go to your rides page, e.g.
   `https://business.bolt.eu/company/400543/rides/orders?endDate=2026-01-01&startDate=2025-06-01`
5. Set your date range, then click the green **⬇ Export all invoices** button (bottom-left).

> Temporary add-ons are removed when Firefox restarts. Re-load it the same way, or
> see below for a permanent install.

## Install (permanent)

Temporary add-ons disappear on restart. For a lasting install you must package + sign:

1. Zip the **contents** of this folder (so `manifest.json` is at the zip root).
2. Submit it to https://addons.mozilla.org/developers/ as an **unlisted** add-on to get
   it signed (free), then install the signed `.xpi`.
   Alternatively, use Firefox Developer Edition / ESR with
   `xpinstall.signatures.required = false` in `about:config` and install the zip as an `.xpi`.

## Notes / tuning

- The page loads rows as you scroll. The scroll loop waits ~1.1s between steps; if your
  list is very large and some rows are missed, increase the `sleep(1100)` value in
  `content.js`.
- All fetches reuse your logged-in session (`credentials: "include"`), so you must be
  signed in to Bolt for Business in the same Firefox profile.
- ZIP uses "store" (no compression) — PDFs are already compressed, so the file size is
  essentially the sum of the PDFs.
