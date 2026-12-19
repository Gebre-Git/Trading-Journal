import assert from 'node:assert/strict';

// Reuse the isolated browser and intercepted REST calls from the session test.
export async function verifyTradeWorkflow(page, writes) {
  const button = name => page.getByRole('button', { name }).first();
  const latest = table => writes.findLast(([name, method]) => name === table && method === 'POST')[2];
  const input = label => page.getByText(label, { exact: true }).locator('..').locator('input');
  const status = page.getByText('Trade Status', { exact: true }).locator('..').locator('select');
  await button(/^New Trade$/).click();
  await status.selectOption('Open');
  await button(/3. Risk/).click();
  await input('Planned Entry *').fill('100');
  await input('Planned Stop Loss *').fill('98');
  await input('Target Take Profit *').fill('106');
  await input('Lot Size').fill('0.5');
  await page.getByLabel('Units per lot').fill('100');
  await button(/4. Partial/).click();
  await button(/Add Exit Level/).click();
  await button(/5. Review/).click();
  await button(/Save as Open/).click();
  await page.getByTitle('Close Trade').first().click();
  const plan = latest('trades');
  assert.deepEqual([plan.status, plan.planned_position_size, plan.planned_risk_amount], ['Open', 0.5, 100]);
  assert.equal(plan.checklist_snapshot.adherencePercent, null);
  assert.equal(plan.quality_setup, null);
  await button(/Partial Win/).click();
  await page.getByLabel('commission', { exact: true }).fill('2');
  await page.getByLabel('fees', { exact: true }).fill('1');
  await page.getByLabel(/swap/i).fill('-1');
  await page.getByLabel('slippage', { exact: true }).fill('0.5');
  await button(/Save partial exit/).click();
  await page.getByText(/Partial exit saved/).first().waitFor();
  const partial = latest('trades');
  assert.deepEqual([partial.status, partial.result_net_pl, partial.result_r_multiple], ['Open', 145.5, 1.455]);
  assert.equal(latest('trade_exits').length, 1);
  await page.getByTitle('Close Trade').first().click();
  await button(/🔴 Loss/).click();
  await button(/Close as Win/).click();
  await page.getByText(/Trade closed as Win/).first().waitFor();
  const end = latest('trades');
  assert.deepEqual([end.status, end.actual_exit, end.result_net_pl, end.result_r_multiple],
    ['Closed', 102, 95.5, 0.955]);
  assert.deepEqual(latest('trade_exits').map(e => e.realized_pl), [145.5, -50]);
  await page.getByTitle('Edit Trade').first().click();
  await status.selectOption('Open');
  await button(/5. Review/).click();
  await button(/Update Trade/).click();
  await page.getByText('Trade saved.', { exact: true }).first().waitFor();
  const reopened = latest('trades');
  assert.deepEqual([reopened.status, reopened.actual_exit, reopened.result_net_pl, reopened.actual_swap],
    ['Open', 0, 0, 0]);
  assert.equal(writes.findLast(([table]) => table === 'trade_exits')[1], 'DELETE');
  // A direct status change still requires a confirmed fill, never an assumed target.
  await button(/Edit Trade/).click();
  await status.selectOption('Closed');
  await button(/5. Review/).click();
  await button(/Review exit/).click();
  await button(/Breakeven/).click();
  await page.getByLabel('commission', { exact: true }).fill('1');
  await button(/Close as Loss/).click();
  await page.getByText(/Trade closed as Loss/).first().waitFor();
  assert.equal(latest('trades').result_net_pl, -1);
  assert.equal(latest('trade_exits').length, 1);
  console.log('PASS open, partial close, final close, persisted payloads and reopen');
}
