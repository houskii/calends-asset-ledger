import { f } from './words.ts';

export const commonIntervals = [1, 2, 3, 6, 12];
export const cycleLabel = (months: number) => {
  if (months === 1) return f('Every month');
  if (months === 12) return f('Every year');
  if (months === 6) return f('Every six months');
  return f('Every N months').replace('{n}', String(months));
};
