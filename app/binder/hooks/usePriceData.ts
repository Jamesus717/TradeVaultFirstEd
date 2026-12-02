'use client';

import { useEffect, useState } from 'react';
import type { CardPrice } from '../types';
import { fetchWithRetry } from '../../../lib/fetchSets';

// Outside the hook, at module level:
const pendingRequests = new Map<string, Promise<Response>>();

export function usePriceData(
  cardId: string,
  cardName: string,
  setName: string,
  variant: string,
  enabled: boolean = true
): CardPrice {
  const [price, setPrice] = useState<CardPrice>({
    priceLow: null,
    priceMid: null,
    priceHigh: null,
    currency: 'GBP',
    sampleSize: null,
    source: 'tcgplayer',
    fetchedAt: null,
    lowConfidence: false,
    loading: true,
    error: null,
  });

  useEffect(() => {
    if (!enabled || !cardId || !cardName) {
      // Delay state update slightly to avoid calling setState synchronously in effect
      const timer = setTimeout(() => {
        setPrice(prev => ({ ...prev, loading: false }));
      }, 0);
      return () => clearTimeout(timer);
    }

    let cancelled = false;

    async function fetchPrice() {
      setPrice(prev => ({ ...prev, loading: true, error: null }));
      
      try {
        // Keyed by variant too: a reverse holo has its own price, so sharing
        // one in-flight request per card showed whichever variant asked first.
        const cacheKey = `${cardId}|${variant === 'Reverse Holo' ? 'reverse' : 'base'}`;
        
        let requestPromise = pendingRequests.get(cacheKey);
        
        if (!requestPromise) {
          const params = new URLSearchParams({
            cardId,
            cardName,
            setName: setName ?? '',
            variant: variant ?? '',
          });

          // Retries 5xx: the route returns 503 when the flaky upstream
          // fails and there is no stored price yet; a retry usually works.
          requestPromise = fetchWithRetry(
            `/api/pokemon/price?${params.toString()}`,
            1
          );
          pendingRequests.set(cacheKey, requestPromise);
          
          // Clean up after response
          requestPromise.finally(() => {
            pendingRequests.delete(cacheKey);
          });
        }

        // Must clone the response since multiple components might await the same promise
        // and try to read the body. We can only read a response body once.
        const response = (await requestPromise).clone();

        if (response.status === 429) {
          if (!cancelled) {
            setPrice(prev => ({
              ...prev,
              loading: false,
              error: 'Rate limit reached',
            }));
          }
          return;
        }

        if (!response.ok) {
          throw new Error('Price fetch failed');
        }

        const data = await response.json();

        if (!cancelled) {
          setPrice({
            priceLow: data.priceLow ?? null,
            priceMid: data.priceMid ?? null,
            priceHigh: data.priceHigh ?? null,
            currency: 'GBP',
            sampleSize: data.sampleSize ?? null,
            source: data.source ?? 'tcgplayer',
            fetchedAt: data.fetchedAt ?? null,
            lowConfidence: data.lowConfidence ?? false,
            loading: false,
            error: null,
          });
        }
      } catch {
        if (!cancelled) {
          setPrice(prev => ({
            ...prev,
            loading: false,
            error: 'Unavailable',
          }));
        }
      }
    }

    fetchPrice();
    return () => { cancelled = true; };
  }, [cardId, cardName, setName, variant, enabled]);

  return price;
}