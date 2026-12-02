# LEB EATS collection
The GitHub Pages storefront is at [the collection page](https://lebeats.uk/order/). The collection Worker owns payment calls and a separate D1 database. The existing loyalty service is independent. The website offers phone collection while Square is disconnected.

## Connect Dan’s business
Use a Square developer application owned by the same LEB EATS business, or a seller-authorised integration. Dan can create an application in the [Square Developer Console](https://developer.squareup.com/apps) using his existing account. A public Square ordering link is unnecessary. For a single merchant-owned application, set its production application ID, server access token and the correct Leicester location ID. An agency-owned OAuth app needs its own seller consent and token refresh flow before use.

Configure the following bindings on the collection Worker through the [Cloudflare dashboard](https://dash.cloudflare.com/) or Wrangler secret prompts. Keep the server token out of Git, Pages, URLs, email and chat. Use credentials for this restaurant only.

| Binding | Value |
| --- | --- |
| SQUARE_APPLICATION_ID | Square application ID for the selected environment |
| SQUARE_ACCESS_TOKEN | Server-side credential for that application and merchant |
| SQUARE_LOCATION_ID | Exact active GBP location used on Dan’s till |
| SQUARE_ITEM_MAP | JSON object mapping fixed dish keys in [the collection menu](../../order/menu.json) to verified Square item **variation** IDs. Only include items Dan wants to sell. |
| PREP_MINUTES | Kitchen lead time in whole minutes. Defaults to 30, with a 30-minute floor. |
| ORDERS_PER_SLOT | Dan’s agreed maximum orders per 15-minute collection slot |

The Square catalogue supplies location prices, item availability, stock when tracked and the financial total including applicable taxes and offers. Confirm the mapped variations, prices, VAT and kitchen routing with Dan. The website displays every dish. Fixed dishes with confirmed variations can take online payment once activated. Dishes flagged `needsChoices`, unmapped variations and items unavailable online can be included in a phone basket. Required choices need a selection interface and verified till modifiers before online sale. Collection times use the location’s Square business hours and Europe/London time. Phone customers can pick a preferred quarter-hour using the published shop hours and confirm it when they call. Online checkout also leaves time for card authorisation. Each Square hold automatically cancels on or before the latest permitted payment time. The Worker rechecks that cutoff before capture and during reconciliation. Confirm holiday closures before opening service and pause online ordering when needed.

The public Worker uses `SQUARE_ENVIRONMENT=production` and initially `ACCEPT_PAYMENTS=false` in [its configuration](./wrangler.jsonc). Pausing removes the public card form and rejects new quotes and payment submissions. Test in a separate Square Sandbox environment first. For a private physical-till trial, use a separate restricted deployment or a local checkout with Dan present. Test one agreed low-value pickup, confirm buyer and till show the same paid amount, name and collection time, verify kitchen ticket timing where applicable, mark it picked up and record/refund the test. Only then enable the public switch. The production domain blocks sandbox checkout.

## Operation
Use `node --test .github/collection/test/checkout.test.mjs` with Node 22.13+ or 24+. Apply [the D1 schema](./schema.sql) to the dedicated collection database before Worker deployment. Deploy using the collection configuration; the site itself publishes from the repository’s main branch through GitHub Pages.

The browser reviews the Square-calculated total before tokenisation. The Worker authorises and settles that same pickup order using stable payment keys. On an uncertain result the customer checks their reference; the status endpoint and scheduled reconciliation look up the original payment. Staff can use the eight-character website reference in the pickup note to reconcile an unresolved payment in Square. Do not start a replacement charge while a reference is unresolved.

Anonymous daily counts in `collection_activity` record page views, first basket add, checkout review and phone taps per page load, respecting the existing measurement opt-out, Do Not Track and Global Privacy Control. No contact data or order references go into activity events. Count unique paid orders from `checkouts`; match Square payment IDs against Square sales and refunds for net amounts, excluding agreed test purchases. Operational payment records are independent of optional analytics.
