import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressKind, mergeNetworks, parseWalletAddresses, walletPanel } from './wallet.js';

test('recognises EVM, Bitcoin, Tron and Solana addresses', () => {
  assert.equal(addressKind('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'), 'evm');
  assert.equal(addressKind('bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h'), 'bitcoin');
  assert.equal(addressKind('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'), 'bitcoin');
  assert.equal(addressKind('TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G'), 'tron');
  assert.equal(addressKind('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'), 'solana');
  assert.equal(addressKind('vitalik.eth'), null);
});

test('the Settings field takes several addresses, once each, ignoring junk', () => {
  assert.deepEqual(
    parseWalletAddresses('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045,  0xD8DA6BF26964AF9D7EED9E03E53415D37AA96045\nhello; bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h'),
    ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h'],
  );
  assert.deepEqual(parseWalletAddresses(''), []);
});

test('two addresses on one chain add up into one network', () => {
  const nets = mergeNetworks([
    { network: { id: 'base', name: 'Base', totalUSD: 30, tokens: [{ symbol: 'ETH', name: 'Ether', balance: 0.01, valueUSD: 30 }] } },
    { network: { id: 'solana', name: 'Solana', totalUSD: 50, tokens: [{ symbol: 'SOL', name: 'Solana', balance: 0.3, valueUSD: 50 }] } },
    { network: { id: 'base', name: 'Base', totalUSD: 40, tokens: [{ symbol: 'ETH', name: 'Ether', balance: 0.01, valueUSD: 30 }, { symbol: 'USDC', name: 'USDC', balance: 10, valueUSD: 10 }] } },
  ]);
  assert.deepEqual(nets.map((n) => [n.id, n.totalUSD]), [['base', 70], ['solana', 50]]);
  assert.deepEqual(nets[0].tokens.map((t) => [t.symbol, t.balance]), [['ETH', 0.02], ['USDC', 10]]);
});

test('the panel lists holdings across chains and keeps the fields older apps read', () => {
  const p = {
    addresses: ['0xabc', 'bc1q'], totalValueUSD: 1100, change24hPercent: -2.5,
    networks: [
      { id: 'bitcoin', name: 'Bitcoin', totalUSD: 1000, nativeToken: 'BTC', tokens: [{ symbol: 'BTC', name: 'Bitcoin', balance: 0.01, valueUSD: 1000, priceUSD: 100000 }] },
      { id: 'base', name: 'Base', totalUSD: 100, nativeToken: 'ETH', tokens: [{ symbol: 'ETH', name: 'Ether', balance: 0.03, valueUSD: 100, priceUSD: 3333 }] },
    ],
  };
  const w = walletPanel(p);
  assert.equal(w.totalUsd, '1100.00');
  assert.deepEqual(w.holdings.map((h) => `${h.symbol}@${h.network}`), ['BTC@Bitcoin', 'ETH@Base']);
  assert.equal(w.balanceBase, '0.0300');
  assert.equal(w.ethChange, '-2.50');
  assert.equal(w.network, 'BITCOIN · BASE');
});

test('a wallet with nothing on it shows at $0 instead of loading forever', () => {
  const w = walletPanel(null, ['0xabc']);
  assert.equal(w.totalUsd, '0.00');
  assert.deepEqual(w.holdings, []);
  assert.equal(walletPanel(null), null);
});
