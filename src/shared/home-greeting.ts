export interface GreetingRule {
  id: number;
  start: string;
  end: string;
  weight: number;
  weekdays: number[];
  date_from?: string | null;
  date_to?: string | null;
  text_zh?: string | null;
  text_en?: string | null;
}

export interface HomeGreetingCopy {
  rules: GreetingRule[];
  deviceSeed: number;
  fetchedAt: number;
}

export const homeGreetingLifetime = 7 * 24 * 60 * 60 * 1000;

export function greetingHash(text: string, hash = 0x811c9dc5): number {
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}
