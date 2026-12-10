// 配信中の図を描画し、文字の端とSVGの棒の実際の端を測る。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function review() {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:8460/dashboard/municipality-v2/', { waitUntil: 'domcontentloaded' });
    for (const lang of ['ja', 'en']) {
      await page.locator('[data-lang="'+lang+'"]').click();
      for (const width of [1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const stage of [1, 2, 3]) {
          await page.locator('[data-stage="'+stage+'"]').click();
          const gaps = await page.locator('.flow-source').evaluateAll(labels => labels.map(label => {
            const source = label.classList.contains('fund') ? 'fund' : 'city';
            const edge = document.querySelector('.flow-ribbons rect.'+source).getBoundingClientRect().left;
            const name = label.querySelector('.flow-name').getBoundingClientRect();
            const amount = label.querySelector('strong').getBoundingClientRect();
            const scale = label.getBoundingClientRect().width / parseFloat(getComputedStyle(label).width);
            return {source, vertical:(amount.top-name.bottom)/scale, horizontal:(edge-amount.right)/scale};
          }));
          for (const g of gaps) {
            assert.ok(g.vertical >= 11.9 && g.horizontal >= 23.9, JSON.stringify({lang,width,stage,...g}));
          }
          const mapGap = await page.locator('.payment-flow').evaluate(figure => {
            const section = figure.closest('.section');
            const scale = figure.getBoundingClientRect().width / parseFloat(getComputedStyle(figure).width);
            return (section.nextElementSibling.getBoundingClientRect().top-section.getBoundingClientRect().bottom)/scale;
          });
          assert.ok(mapGap >= 63.9, JSON.stringify({lang,width,stage,mapGap}));
          if (width === 1440 && stage === 2 && lang === 'ja') {
            await page.locator('.payment-flow').screenshot({path:'/tmp/city-flow-spacing.png'});
          }
        }
        await page.locator('[data-page="expiry"]').click();
        for (const stage of [0, 1, 2, 3]) {
          await page.locator('[data-stage="'+stage+'"]').click();
          const gaps = await page.locator('.return-result').evaluate(card => {
            const section = card.nextElementSibling;
            const heading = section.querySelector('.section-head').getBoundingClientRect();
            const body = section.querySelector('.section-body').getBoundingClientRect();
            const box = card.getBoundingClientRect();
            const scale = box.width / parseFloat(getComputedStyle(card).width);
            return {between:(heading.top-box.bottom)/scale, within:(body.top-heading.bottom)/scale};
          });
          assert.ok(gaps.between >= 63.9 && gaps.within > 0 && gaps.within < gaps.between, JSON.stringify({lang,width,stage,...gaps}));
        }
        await page.locator('[data-page="overview"]').click();
      }
    }
  } finally { await browser.close(); }
}
review().catch(error => { console.error(error); process.exitCode=1; });
