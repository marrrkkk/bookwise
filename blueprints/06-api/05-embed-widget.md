# The Embeddable Booking Widget

**Status:** Normative · **Owner:** `06-api` · **Phase:** 8

A tenant pastes two lines into their own website and gets a working booking flow. This must work inside
sites we do not control, which shapes every decision here.

---

## 1. Two options, and when each is used

| Option | How | When to recommend it |
|---|---|---|
| **Inline embed** (default) | A `<div>` whose height is driven by a small loader script that mounts an iframe and resizes it | Almost always: it keeps the booking flow inside the tenant's page and cannot break their layout |
| **Button / popup** | A `<button data-bookwise>` that opens a full-screen dialog | Pages where an inline block would push content down too far, e.g. a hero |

Both use the same iframe document; the popup is the same document in a dialog shell with the parent page's
scroll locked.

---

## 2. The snippet

```html
<script src="https://app.bookwise.app/embed/v1.js" async></script>
<div
  data-bookwise
  data-tenant="acme"
  data-mode="inline"           <!-- inline | popup -->
  data-service="haircut"       <!-- optional: jump straight to a service -->
  data-accent="#4f46e5"        <!-- optional override; defaults to the tenant's brand colour -->
  data-theme="auto"            <!-- auto | light | dark -->
  style="min-height:640px">
</div>
```

`v1.js` is ≤ 6 KB gzipped, has no dependencies, and:

1. finds every `[data-bookwise]` element;
2. reads its data attributes;
3. creates an `<iframe src="https://app.bookwise.app/embed/{tenant}?…">` with `loading="lazy"`,
   `title="Book an appointment"`, and `allow="payment"`;
4. listens for `postMessage` height updates (debounced, §5) and sets the iframe's height;
5. listens for `bookwise:booked` and dispatches a DOM event on the host element so the host page can react.

If JavaScript is disabled, the `<noscript>` inside the div contains a normal link to
`https://app.bookwise.app/b/{tenant}`, which is a complete, working booking page. **The embed is never the
only path to booking.**

---

## 3. What runs inside the iframe

The **same** booking components as `/b/[slug]` (`03-design/05-components.md` §7), rendered by the same route
handler with three differences:

| Difference | Why |
|---|---|
| No page header (logo, business name) | The host page already shows it |
| The confirmation renders inline, with a "You can close this" note, instead of navigating to a page | There is no page to navigate to |
| The summary bar becomes inline, not fixed to the viewport bottom | A fixed bar inside an iframe cannot escape the frame and looks broken at short heights |

Everything else — steps, validation, availability, the policy notice, the payment element — is identical
because it is the same code. A separate "widget" implementation would drift within a month.

---

## 4. Security

| Concern | Control |
|---|---|
| Clickjacking the booking flow to trick a payment | `Content-Security-Policy: frame-ancestors *` on `/embed/*` (it must be framable) but `frame-ancestors 'none'` on `/app/*`, `/me/*`, `/ops/*`, and `X-Frame-Options: DENY` on `/app` |
| The embed leaking into a hostile parent | The iframe never trusts `postMessage` input; it only *sends*. It reads no data from the parent |
| Cookies in an iframe | The booking session uses `SameSite=None; Secure` only for the hold session key, and nothing else is cookie-based on `/embed`; third-party cookie restrictions therefore cannot break the flow |
| Payment inside an iframe | Stripe Elements works in an iframe with `allow="payment"`; a 3-D Secure redirect escapes the frame and returns to the embed URL, which is why the embed sets a `return_url` scoped to `/embed/{tenant}/return` |
| The parent page injecting content | The iframe's origin is `app.bookwise.app`; `sandbox` is **not** used because it would break payments |
| Tenant-supplied theme values | The accent override is validated as a hex colour and clamped exactly as `06.1 of 02-tokens-color.md` describes |

`Content-Security-Policy` on `/embed/*`: `default-src 'self'; script-src 'self' https://js.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; connect-src 'self' https://api.stripe.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:;`

---

## 5. Height negotiation

A fixed height is wrong: step 1 with 12 services is taller than step 4 with three fields.

```js
// inside the iframe
const ro = new ResizeObserver(entries => {
  const height = Math.ceil(entries[0].contentRect.height);
  parent.postMessage({ type: 'bookwise:height', height }, '*');
});
ro.observe(document.getElementById('embed-root'));

// send immediately on load and on every route/step change
```

The loader validates the message (`type` is one of ours, `height` is a number between 400 and 3000) before
applying it. Anything else is ignored — a parent page must never be able to control the iframe by sending
messages, and the iframe never acts on a received message.

Debounce: 100 ms, so a layout animation does not produce a resize storm.

---

## 6. Events sent to the host page

```js
parent.postMessage({
  type: 'bookwise:booked',
  appointment: { id, reference, start_at, service_name }   // no client data, ever
}, '*');
```

| Event | Payload | Use |
|---|---|---|
| `bookwise:ready` | `{ tenant }` | Host can show/hide a wrapper |
| `bookwise:step` | `{ step }` | Analytics |
| `bookwise:booked` | `{ appointment }` | Conversion tracking, closing a popup |
| `bookwise:error` | `{ code, message }` | Host can display a fallback |

**No personal data crosses the boundary.** The host page receives an appointment id and a start time, never
a name, an email, or an amount. A tenant that needs the detail has their own API for it.

`postMessage` uses `'*'` as the target origin because the loader cannot know the parent's origin in advance,
and the payloads are deliberately non-sensitive. This is a considered trade-off, documented here so that a
future reviewer does not "fix" it into a leak: the alternative (`document.referrer`-derived origin) is
unreliable behind proxies.

---

## 7. Theming

| Input | Effect |
|---|---|
| `data-accent` | Overrides `--color-accent-solid` and its four dependants inside the iframe, using the same clamp as the booking page |
| `data-theme` | `light` forces light; `dark` forces dark; `auto` follows the **host page's** `prefers-color-scheme` (read inside the iframe, which inherits the OS setting, not the page's CSS) |
| `data-radius` | `sharp` / `default` / `round` → radius scale multiplier 0.5 / 1 / 1.5, clamped |
| Tenant's own settings | The iframe reads the tenant's logo, display font and brand colour unless overridden |

The embed never inherits the host page's CSS. It cannot: it is a separate document. It matches the tenant's
brand, which is the only styling that matters for trust.

---

## 8. Performance

| Budget | Value |
|---|---|
| `v1.js` | ≤ 6 KB gzipped, no dependencies |
| Iframe first paint | ≤ 1.2 s on 4G mid-tier |
| Iframe JS | ≤ 90 KB gzipped (same as `/b`) |
| Height messages | ≤ 10 per interaction |
| Blocking of the host page | None: the script is `async` and the iframe is `loading="lazy"` |

The iframe document preconnects to Stripe only when the payment step is reached, so a tenant that takes no
deposits never pays that connection cost.

---

## 9. Failure behaviour

| Failure | Behaviour |
|---|---|
| The iframe fails to load | The loader replaces it after 8 s with a plain link to the full booking page and a sentence |
| The tenant's slug is invalid | The iframe shows a short message with no error detail; the console gets a `bookwise:error` message |
| The host page has a Content-Security-Policy that blocks the iframe | Nothing can be detected inside the iframe. The loader's `<noscript>`-equivalent fallback is therefore always rendered as a sibling link, visible if the iframe stays empty: the loader sets a timeout and reveals the link |
| The host page is served over `http` | The iframe still loads (mixed-content restrictions apply to the frame's subresources, not to a secure frame); a console warning suggests `https` |
| Third-party cookies blocked | No effect: the hold session uses a first-party cookie **inside the iframe's own origin**, which is app.bookwise.app |

---

## 10. What the embed does not do

- It does not render the tenant's service list as HTML for SEO. The booking page exists for that; the embed
  is a transactional surface, and SEO belongs to the tenant's own site.
- It does not support multiple tenants in one page. One div, one tenant.
- It does not expose a JS API to drive the flow (no `bookwise.open({ service })` beyond the initial data
  attribute). A JS API would freeze our internal step model into a public contract.
- It does not auto-resize to a height below 480 px. A booking flow at 320 px tall is unusable, and a parent
  page that wants that is asking for a broken experience.

---

## 11. Tests

| Case | Assertion |
|---|---|
| Inline embed on a page with a strict CSP | Falls back to the link within 8 s |
| Height messages | The iframe's steps produce monotonically sensible heights; no height outside 400–3000 is applied |
| `postMessage` from a hostile parent | Ignored by the iframe |
| Booking completes inside the iframe | `bookwise:booked` fires with no personal data; the appointment exists server-side |
| 3-D Secure | The redirect returns to `/embed/{tenant}/return` and the flow resumes at the confirmation |
| Dark host page with `data-theme="auto"` | The iframe renders dark |
| Accent override | Clamped; a contrast test passes with the override applied |
| No JavaScript in the host page | The `<noscript>` link works |
| Two embeds on one page | Independent heights; no message cross-talk (each loader instance scopes its listener by iframe reference) |
