// 配信中の市町村ダッシュボードを、新しいブラウザセッションで確認する。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function review(page) {
  const content = page.locator('#content');
  async function navigate(name) {
    await page.locator('[data-page="' + name + '"]').click();
    await page.waitForURL('**/#' + name);
    await page.locator('[data-page="' + name + '"][aria-current="page"]').waitFor();
  }
  await page.goto('http://127.0.0.1:8460/dashboard/municipality-v2/');
  assert.equal(await page.locator('#view-date').inputValue(), '2026-12-05');
  const total = page.locator('.flow-city-total strong');
  assert.match(await total.innerText(), /78\.7/);
  assert.deepEqual(await page.locator('.flow-vendor strong').allTextContents(), ['41.6 RLUSD', '37.1 RLUSD']);
  assert.deepEqual(await page.locator('.flow-location-total').allTextContents(), ['46.5 RLUSD','16.2 RLUSD','16 RLUSD']);
  const centralRates = page.locator('.flow-shelters li').nth(1).locator('.flow-level b');
  assert.deepEqual(await centralRates.allTextContents(), ['1.2倍','1.5倍']);
  await page.locator('[data-period="daily"]').click();
  assert.deepEqual(await centralRates.allTextContents(), ['1.5倍']);
  assert.match(await total.innerText(), /^26\s/);
  const dailyVendor = parseFloat(await page.locator('.flow-vendor strong').first().innerText());
  await page.locator('.flow-vendor a').first().click();
  await page.getByRole('columnheader',{name:'支払額（表示日分・RLUSD）'}).waitFor();
  const payments=await content.locator('table').first().locator('tbody tr td:nth-child(3)').allTextContents();
  assert.equal(payments.reduce((sum, amount)=>sum+Number(amount),0),dailyVendor);
  await navigate('overview');
  await page.locator('[data-period="cumulative"]').click();
  for (const [stage, amount] of ['0','52.7','78.7','78.7'].entries()) {
    await page.locator('[data-stage="' + stage + '"]').click();
    await navigate('overview');
    if (stage === 0) {
      assert.equal(await page.locator('.flow-body').count(), 0);
      assert.match(await page.locator('.payment-status').innerText(), /0 RLUSD/);
    } else {
      assert.equal(parseFloat(await total.innerText()), Number(amount));
      await page.locator('.flow-vendor a').first().click();
      await page.getByRole('heading', {name:'事業者Xへの支払い'}).waitFor();
    }
    for (const name of ['roster','donors','expiry','partners']) {
      await navigate(name);
      assert.ok(await content.locator('h1').textContent());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    }
    await navigate('expiry');
    assert.match(await content.innerText(), stage===3 ? /回収済み額/ : /回収予定額/);
    assert.equal(await content.locator('a[href="#donors"]').count(), 0);
  }
  await page.locator('[data-stage="2"]').click();
  await navigate('roster');
  await page.locator('.roster-toggle').first().click();
  await page.locator('.roster-members:visible a').first().click();
  await page.waitForURL('**/#people/*');
  await navigate('partners');
  await page.locator('[data-open-register="避難所"]').click();
  const dialog=page.locator('dialog[open]');
  await dialog.locator('input').fill('検査用避難所');
  await dialog.getByRole('button',{name:'登録する',exact:true}).click();
  await content.getByText('検査用避難所',{exact:true}).waitFor();
  await navigate('donors');
  await content.locator('summary').click();
  assert.equal(await content.locator('tr').filter({hasText:'市内合計'}).locator('td').nth(1).textContent(),'12');
  await page.locator('#view-date').fill('2026-12-06');
  await content.getByText('この日付の記録はありません。').waitFor();
  await page.locator('#today').click();
  assert.equal(await page.locator('#view-date').inputValue(),'2026-12-05');
}

(async () => {
  const browser=await chromium.launch({channel:'chrome'});
  try {
    for (const width of [1280,1440,1920]) {
      const page=await browser.newPage({viewport:{width,height:1000}});
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      await review(page);
      assert.deepEqual(errors,[]);
      await page.close();
      console.log(width+'px 合格');
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
