import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletView } from './walletView.ts';

test('wallet: holdings across chains, total and the portfolio change', () => {
  const v = walletView({
    address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
    addresses: ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h'],
    totalUsd: '338525.50', change24hPercent: -1.234,
    networks: [{ id: 'bitcoin', name: 'Bitcoin', totalUSD: 328875 }, { id: 'base', name: 'Base', totalUSD: 0 }],
    holdings: [{ symbol: 'BTC', balance: 5.5164696, valueUSD: 328875.37, network: 'Bitcoin' }, { symbol: 'ETH', balance: 0.004521, valueUSD: 12.5, network: 'Base' }],
    balanceBase: '5.8', ethChange: '-1.23',
  });
  assert.equal(v.total, '$338,526');
  assert.equal(v.changeLabel, '-1.23% 24h');
  assert.deepEqual(v.holdings.map((h) => [h.label, h.balance, h.value]), [['BTC · Bitcoin', '5.52', '$328,875'], ['ETH · Base', '0.00452', '$12.50']]);
  assert.deepEqual(v.networks, ['Bitcoin']);
  assert.equal(v.addressLabel, '0xd8dA…6045 + 1 more');
});

test('wallet: a server before 1.1.7 (Base ETH only) still shows', () => {
  const v = walletView({ address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', totalUsd: '12.5', balanceBase: '0.0045', ethChange: '2.10' });
  assert.equal(v.total, '$12.50');
  assert.equal(v.changeLabel, '+2.10% 24h');
  assert.deepEqual(v.holdings.map((h) => h.label), ['ETH · Base']);
  assert.equal(v.addressLabel, '0xd8dA…6045');
});
