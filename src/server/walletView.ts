// The Command screen's wallet panel: what to show from the server's `crypto` message, for any
// chain (the same file in the web and mobile apps).

export interface WalletInput {
  address: string;
  addresses?: string[];
  totalUsd: string;
  change24hPercent?: number;
  networks?: { id: string; name: string; totalUSD: number }[];
  holdings?: { symbol: string; balance: number; valueUSD?: number; network?: string }[];
  balanceBase: string;
  ethChange: string;
}

export interface WalletView {
  total: string;
  change: number;
  changeLabel: string;
  /** The largest holdings: "ETH · Base", "0.42", "$1,234". */
  holdings: { key: string; label: string; balance: string; value: string }[];
  /** Chains the wallet has something on, largest first. */
  networks: string[];
  /** "0xd8dA…6045" or "0xd8dA…6045 + 2 more". */
  addressLabel: string;
}

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2, minimumFractionDigits: n >= 100 ? 0 : 2 })}`;

function amount(n: number) {
  if (!Number.isFinite(n)) return '0';
  if (n === 0) return '0';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Math.abs(n) >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return n.toPrecision(3).replace(/0+$/, '').replace(/\.$/, '');
}

export const shortAddress = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export function walletView(c: WalletInput): WalletView {
  const change = Number(c.change24hPercent ?? c.ethChange ?? 0) || 0;
  const addresses = c.addresses?.length ? c.addresses : [c.address].filter(Boolean);
  const holdings = c.holdings
    ? c.holdings.slice(0, 3).map((h, i) => ({
      key: `${h.symbol}-${h.network ?? ''}-${i}`,
      label: h.network ? `${h.symbol} · ${h.network}` : h.symbol,
      balance: amount(h.balance),
      value: h.valueUSD !== undefined ? usd(h.valueUSD) : '',
    }))
    // A server before 1.1.7: its one Base ETH balance.
    : [{ key: 'eth', label: 'ETH · Base', balance: c.balanceBase, value: '' }];
  return {
    total: usd(Number(c.totalUsd) || 0),
    change,
    changeLabel: `${change >= 0 ? '+' : ''}${change.toFixed(2)}% 24h`,
    holdings,
    networks: (c.networks ?? []).filter((n) => n.totalUSD > 0).map((n) => n.name),
    addressLabel: addresses.length > 1 ? `${shortAddress(addresses[0])} + ${addresses.length - 1} more` : shortAddress(addresses[0] ?? ''),
  };
}
