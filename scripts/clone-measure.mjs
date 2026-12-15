// Clone-protocol measurement helper (03-design/10-design-clone-protocol.md §3).
// Usage (codespace): node scripts/clone-measure.mjs <url> <out-prefix>
// Loads the reference page at 1440x900 and 390x844, screenshots to
// <out-prefix>-1440.png / <out-prefix>-390.png (NEVER committed — reference
// assets stay out of the repo per MASTERPROMPT §3.9), and prints a JSON
// computed-style table for the primary button and the first email/text
// input (plus password when present). Colours are recorded as roles only
// by the analyst; this script dumps raw values for the mapping table.
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'https://calendly.com/login';
const outPrefix = process.argv[3] ?? '/tmp/clone-capture';

const MEASURE_FN = () => {
  const pick = (sels) => {
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && el.getBoundingClientRect().height > 0) return el;
    }
    return null;
  };
  const describe = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      type: el.getAttribute('type'),
      text: (el.innerText || el.getAttribute('placeholder') || '')
        .trim()
        .slice(0, 60),
      rect: {
        w: Math.round(r.width),
        h: Math.round(r.height),
        x: Math.round(r.left),
        y: Math.round(r.top),
      },
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing,
      padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      borderRadius: cs.borderRadius,
      gap: cs.gap,
      marginBottom: cs.marginBottom,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
    };
  };
  const buttons = [
    ...document.querySelectorAll(
      'button, [role="button"], input[type="submit"]',
    ),
  ];
  const primary =
    buttons.find((b) => b.getAttribute('type') === 'submit') ??
    buttons.find((b) =>
      /continue|sign in|log in|get started/i.test(b.innerText || ''),
    ) ??
    buttons[0] ??
    null;
  const email = pick([
    'input[type="email"]',
    'input[name="email"]',
    'input[autocomplete="email"]',
    'input[type="text"]',
  ]);
  const password = pick(['input[type="password"]']);
  return {
    url: location.href,
    title: document.title,
    primaryButton: describe(primary),
    emailInput: describe(email),
    passwordInput: describe(password),
    allButtons: buttons
      .slice(0, 6)
      .map((b) => (b.innerText || '').trim().slice(0, 40)),
  };
};

const browser = await chromium.launch();
for (const vp of [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
]) {
  const page = await browser.newPage({
    viewport: { width: vp.width, height: vp.height },
  });
  await page
    .goto(url, { waitUntil: 'networkidle', timeout: 45000 })
    .catch(async () => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    });
  await page.waitForTimeout(2500);
  const data = await page.evaluate(MEASURE_FN);
  await page.screenshot({
    path: `${outPrefix}-${vp.name}.png`,
    fullPage: false,
  });
  console.log(`=== viewport ${vp.name} ===`);
  console.log(JSON.stringify(data, null, 2));
  // State measurements (protocol §3: normal → hover → focus-visible):
  // record only changed properties vs the default measurement above.
  const states = {};
  const btnSel = 'button[type="submit"], button';
  await page.hover(btnSel).catch(() => {});
  await page.waitForTimeout(400);
  states.buttonHover = await page.evaluate(MEASURE_FN);
  await page.focus(btnSel).catch(() => {});
  await page.waitForTimeout(300);
  states.buttonFocus = await page.evaluate(MEASURE_FN);
  await page.focus('input[type="email"], input[type="text"]').catch(() => {});
  await page.waitForTimeout(300);
  states.emailFocus = await page.evaluate(MEASURE_FN);
  console.log(`=== states ${vp.name} (primaryButton/emailInput only) ===`);
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(states).map(([k, v]) => [
          k,
          { primaryButton: v.primaryButton, emailInput: v.emailInput },
        ]),
      ),
      null,
      2,
    ),
  );
  await page.close();
}
await browser.close();
