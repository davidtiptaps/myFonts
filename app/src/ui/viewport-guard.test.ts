import { describe, expect, it } from 'vitest';
import { needsReset } from './viewport-guard.ts';

describe('viewport guard', () => {
  it('leaves an aligned viewport alone', () => expect(needsReset(0, 0, 0, 0)).toBe(false));
  it('ignores sub-pixel noise', () => expect(needsReset(0.2, 0, 0, 0.3)).toBe(false));
  it('resets when the page is scrolled (the "inch lower" bug)', () => expect(needsReset(96, 0, 0, 0)).toBe(true));
  it('resets when the visual viewport is offset', () => expect(needsReset(0, 0, 80, 0)).toBe(true));
});
