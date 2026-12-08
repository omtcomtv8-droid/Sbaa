import { AssetInfo } from '../types';

const FIAT_CURRENCIES = new Set([
  'EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD',
  'SEK', 'NOK', 'DKK', 'SGD', 'HKD', 'MXN', 'ZAR', 'TRY',
  'PLN', 'CNH', 'INR', 'BRL', 'IDR', 'PHP', 'PKR', 'THB', 'VND', 'MAD',
]);

// Verified Kraken Spot FX WebSocket v2 pairs (strictly fiat FX — zero crypto, zero OTC)
const KRAKEN_FX_MAP: Record<string, { restPair: string; wsSymbol: string }> = {
  EURUSD: { restPair: 'EURUSD', wsSymbol: 'EUR/USD' },
  GBPUSD: { restPair: 'GBPUSD', wsSymbol: 'GBP/USD' },
  USDJPY: { restPair: 'USDJPY', wsSymbol: 'USD/JPY' },
  USDCAD: { restPair: 'USDCAD', wsSymbol: 'USD/CAD' },
  USDCHF: { restPair: 'USDCHF', wsSymbol: 'USD/CHF' },
  AUDUSD: { restPair: 'AUDUSD', wsSymbol: 'AUD/USD' },
  EURGBP: { restPair: 'EURGBP', wsSymbol: 'EUR/GBP' },
  EURJPY: { restPair: 'EURJPY', wsSymbol: 'EUR/JPY' },
  EURAUD: { restPair: 'EURAUD', wsSymbol: 'EUR/AUD' },
  EURCAD: { restPair: 'EURCAD', wsSymbol: 'EUR/CAD' },
  EURCHF: { restPair: 'EURCHF', wsSymbol: 'EUR/CHF' },
  AUDJPY: { restPair: 'AUDJPY', wsSymbol: 'AUD/JPY' },
};

const MAJOR_BASES = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'NZDUSD']);
const MINOR_BASES = new Set([
  'EURGBP', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'CHFJPY', 'EURAUD',
  'EURCAD', 'EURCHF', 'EURNZD', 'GBPAUD', 'GBPCAD', 'GBPCHF', 'GBPNZD',
  'AUDCAD', 'NZDJPY', 'AUDNZD', 'AUDCHF', 'CADCHF',
]);

export interface GlobalForexPairDescriptor {
  symbol: string;
  label: string;
  base: string;
  quote: string;
  digits: number;
  payout: number;
  tier: 'MAJOR' | 'MINOR' | 'EXOTIC';
  active: boolean;
  krakenRestPair: string | null;
  krakenWsSymbol: string | null;
  yahooSymbol: string;
}

export class BookmapPairRegistry {
  public static isOtcSymbol(symbol: string, assetInfo?: Partial<AssetInfo>): boolean {
    if (assetInfo?.is_otc) return true;
    const s = String(symbol || '').toLowerCase();
    const l = String(assetInfo?.label || '').toLowerCase();
    return s.includes('_otc') || s.endsWith('otc') || l.includes('otc');
  }

  public static isGlobalForexAsset(assetInfo: AssetInfo): boolean {
    if (!assetInfo || !assetInfo.asset) return false;
    if (BookmapPairRegistry.isOtcSymbol(assetInfo.asset, assetInfo)) return false;
    if (assetInfo.type && assetInfo.type !== 'currency') return false;

    const clean = assetInfo.asset.replace(/[^A-Za-z]/g, '').toUpperCase();
    if (clean.length !== 6) return false;
    const base = clean.slice(0, 3);
    const quote = clean.slice(3, 6);
    if (base === quote) return false;
    return FIAT_CURRENCIES.has(base) && FIAT_CURRENCIES.has(quote);
  }

  /**
   * Dynamically derives Global Forex pairs ONLY from the application's live asset catalog.
   * Zero hardcoded standalone pair list; any new Global Forex pair added to the app catalog appears automatically.
   */
  public static extractGlobalForexPairs(appAssets: AssetInfo[]): GlobalForexPairDescriptor[] {
    const seen = new Set<string>();
    const out: GlobalForexPairDescriptor[] = [];

    for (const raw of appAssets || []) {
      if (!BookmapPairRegistry.isGlobalForexAsset(raw)) continue;
      const symbol = raw.asset.replace(/[^A-Za-z]/g, '').toUpperCase();
      if (seen.has(symbol)) continue;
      seen.add(symbol);

      const base = symbol.slice(0, 3);
      const quote = symbol.slice(3, 6);
      const kraken = KRAKEN_FX_MAP[symbol] || null;
      const tier: 'MAJOR' | 'MINOR' | 'EXOTIC' = MAJOR_BASES.has(symbol)
        ? 'MAJOR'
        : MINOR_BASES.has(symbol)
        ? 'MINOR'
        : 'EXOTIC';

      out.push({
        symbol,
        label: raw.label || `${base}/${quote}`,
        base,
        quote,
        digits: raw.digits || (quote === 'JPY' ? 3 : 5),
        payout: Number(raw.payout || 0),
        tier,
        active: raw.active !== false,
        krakenRestPair: kraken?.restPair || null,
        krakenWsSymbol: kraken?.wsSymbol || null,
        yahooSymbol: `${symbol}=X`,
      });
    }

    return out;
  }
}
