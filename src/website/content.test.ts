import { describe, expect, it } from 'vitest';
import { plans, priceLabel } from './content';
describe('Published DovePress prices', () => {
  it('Free is $0', () => { expect(plans.find(p => p.id === 'free')?.cents).toBe(0); expect(priceLabel(0)).toBe('$0'); });
  it('Book Pass is $4.99', () => { expect(plans.find(p => p.id === 'book')?.cents).toBe(499); expect(priceLabel(499)).toBe('$4.99'); });
  it('Series Pass is $14.99', () => { expect(plans.find(p => p.id === 'series')?.cents).toBe(1499); expect(priceLabel(1499)).toBe('$14.99'); });
  it('Page removal is $4.99', () => { expect(plans.find(p => p.id === 'removal')?.cents).toBe(499); });
});
