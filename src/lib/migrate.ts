import type { Bucket, Data, Plan } from './types';

/** The Temp part of Travel. A fixed id, so every device that runs this makes the same change. */
export const TEMP_TRAVEL = 'travel-temp';
/** Share of Travel that goes to Perma (₹3,000 of ₹5,000). */
const PERMA_SHARE = 0.6;

const isTravelFund = (b: Bucket) => b.kind === 'fund' && !b.group && (b.id === 'travel' || /travel/i.test(b.name));

/**
 * Travel is always split into Perma travel and Temp travel, shown together as "Travel".
 * Each part gets its share of the monthly amount from the first month, keeps its own
 * balance and carries it forward; Temp takes from Perma automatically when it runs out.
 * What Travel already had when tracking started is divided the same way (60/40).
 * Safe to run on every load: data that is already split is returned unchanged.
 */
export function splitTravel(data: Data): Data {
  const all = Object.values(data.plans).flatMap((p) => p.buckets);
  if (all.some((b) => b.id === TEMP_TRAVEL || (b.kind === 'fund' && b.group))) return data;
  const perma = all.find(isTravelFund);
  if (!perma) return data;

  const split = (plan: Plan): Plan => {
    const i = plan.buckets.findIndex((b) => b.id === perma.id);
    if (i < 0) return plan;
    const b = plan.buckets[i];
    const permaAmt = Math.round((b.amount * PERMA_SHARE) / 100) * 100;
    const parts: Bucket[] = [
      { ...b, name: 'Perma travel', amount: permaAmt, group: 'Travel' },
      { id: TEMP_TRAVEL, kind: 'fund', name: 'Temp travel', amount: b.amount - permaAmt, group: 'Travel', backup: b.id, locked: b.locked },
    ];
    return { ...plan, buckets: [...plan.buckets.slice(0, i), ...parts, ...plan.buckets.slice(i + 1)] };
  };

  const plans: Record<string, Plan> = {};
  for (const [k, p] of Object.entries(data.plans)) plans[k] = split(p);
  const had = data.opening[perma.id] ?? 0;
  const opening = had ? { ...data.opening, [perma.id]: had - Math.round(had * (1 - PERMA_SHARE)), [TEMP_TRAVEL]: Math.round(had * (1 - PERMA_SHARE)) } : data.opening;
  return { ...data, plans, opening };
}
