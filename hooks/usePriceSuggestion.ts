import { analyzeMarketPrice, MarketAnalysis } from '@/lib/pricing';
import { useEffect, useState } from 'react';

export interface PriceSuggestion extends MarketAnalysis {
  loading: boolean;
}

// Las tarjetas de la lista se montan y desmontan al deslizar: sin esto, cada
// vuelta repetiría la misma consulta a Firestore.
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; result: MarketAnalysis }>();

export function usePriceSuggestion(brand: string, model: string, year: string, currency: "ARS" | "USD", excludeId?: string) {
  const [suggestion, setSuggestion] = useState<PriceSuggestion>({ min: 0, max: 0, avg: 0, count: 0, loading: false });

  useEffect(() => {
    if (!brand || !model || !year || !currency) {
        setSuggestion({ min: 0, max: 0, avg: 0, count: 0, loading: false });
        return;
    }

    // Desde ya: el valor anterior es de otro auto o de otra moneda.
    setSuggestion(prev => ({ ...prev, loading: true }));
    const fetchPrices = async () => {
      try {
        const key = [brand, model, year, currency, excludeId].join("|");
        const hit = cache.get(key);
        const fresh = hit && Date.now() - hit.at < CACHE_MS ? hit.result : null;
        const analysis = fresh ?? (await analyzeMarketPrice(brand, model, Number(year), currency, excludeId));
        if (!fresh) cache.set(key, { at: Date.now(), result: analysis });
        setSuggestion({ ...analysis, loading: false });
      } catch (e) {
        console.error("Error fetching price suggestion", e);
        setSuggestion({ min: 0, max: 0, avg: 0, count: 0, loading: false });
      }
    };

    const debounce = setTimeout(fetchPrices, 1000); 
    return () => clearTimeout(debounce);

  }, [brand, model, year, currency, excludeId]);

  return suggestion;
}
