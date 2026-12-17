// Renders the static Open Graph image (site/public/og.png, 1200x630) from the HTML below.
// Run by hand after changing it:
//
//   node scripts/og-image.mjs
import { chromium } from '@playwright/test';

const categories = [
  ['Medical', '#6cb6ff'],
  ['Fire', '#ff7a5c'],
  ['Alarm', '#f2c14e'],
  ['Vehicle', '#c39bff'],
  ['Rescue', '#5fd3c8'],
  ['Hazard', '#ffa94d'],
];

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 1200px; height: 630px; padding: 72px 80px;
    background: #14161a; color: #e9ebef;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    display: flex; flex-direction: column; justify-content: space-between;
    border-top: 12px solid #ff7a5c;
  }
  .brand { display: flex; align-items: center; gap: 20px; font-size: 40px; font-weight: 700; }
  .mark { background: #ff7a5c; color: #1a0d09; border-radius: 12px; padding: 6px 16px;
    font-size: 30px; letter-spacing: 0.04em; }
  h1 { font-size: 68px; line-height: 1.1; max-width: 980px; letter-spacing: -0.01em; }
  p { font-size: 30px; color: #a2a8b5; margin-top: 20px; }
  .chips { display: flex; gap: 14px; flex-wrap: wrap; }
  .chip { font-size: 24px; padding: 8px 18px; border-radius: 999px; border: 2px solid; }
  .foot { display: flex; justify-content: space-between; font-size: 26px; color: #a2a8b5; }
  .foot strong { color: #e9ebef; }
</style></head><body>
  <div class="brand"><span class="mark">911</span>Fire/EMS Live</div>
  <div>
    <h1>Fire and EMS calls from public 911 data</h1>
    <p>Seattle and San Francisco boards, with plain-English call type explainers</p>
  </div>
  <div class="chips">${categories
    .map(
      ([name, color]) =>
        `<span class="chip" style="color:${color};border-color:${color}">${name}</span>`,
    )
    .join('')}</div>
  <div class="foot"><strong>fire.hardenwallace.dev</strong><span>Unofficial. Not for emergencies: call 911.</span></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.screenshot({ path: 'site/public/og.png' });
await browser.close();
console.log('wrote site/public/og.png');
