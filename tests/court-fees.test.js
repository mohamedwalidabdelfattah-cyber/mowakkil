// tests/court-fees.test.js — الرسوم القضائية (90/1944 المعدّل بـ 126/2009)
import { describe, it, expect } from 'vitest';
import { SELF } from './setup.js';
import { proportionalFee, upfrontBase, calcCourtFee, DEGREES, FEE_DISCLAIMER } from '../web/js/court-fees.js';

describe('حاسبة الرسوم القضائية', () => {
  it('الشرائح النسبية (م 1): 2% لـ 250، 3% لـ 2000، 4% لـ 4000، 5% فوق كده', () => {
    expect(proportionalFee(250)).toBe(5);
    expect(proportionalFee(1000)).toBe(27.5);
    expect(proportionalFee(2000)).toBe(57.5);
    expect(proportionalFee(4000)).toBe(137.5);
    expect(proportionalFee(10000)).toBe(437.5);
    expect(proportionalFee(0)).toBe(0);
    expect(proportionalFee(-5)).toBe(0);
  });
  it('اللي بيتحصّل مقدماً (م 9 بعد 2009) حسب قيمة الدعوى', () => {
    expect(upfrontBase(800)).toBe(800);
    expect(upfrontBase(40000)).toBe(1000);
    expect(upfrontBase(40001)).toBe(2000);
    expect(upfrontBase(100000)).toBe(2000);
    expect(upfrontBase(1000000)).toBe(5000);
    expect(upfrontBase(2000000)).toBe(10000);
    const r = calcCourtFee({ value: 50000, known: 'known', degree: 'primary' });
    expect(r).toMatchObject({ kind: 'proportional', base: 2000, fee: 57.5, fullFee: 2437.5 });
    expect(r.note).toContain('م 9');
  });
  it('الرسوم الثابتة (126/2009): جزئي 5، كلي 15، مستعجل 10، إفلاس 50، استئناف 10/15/30، نقض 75، وقف 40', () => {
    const f = (degree) => calcCourtFee({ known: 'unknown', degree }).fee;
    expect([f('partial'), f('primary'), f('urgent'), f('bankruptcy'), f('appeal-primary'), f('appeal-urgent'), f('appeal-high'), f('cassation'), f('cassation-stay')])
      .toEqual([5, 15, 10, 50, 10, 15, 30, 75, 40]);
    // النقض رسم ثابت حتى لو الدعوى معلومة القيمة
    expect(calcCourtFee({ value: 900000, known: 'known', degree: 'cassation' }).fee).toBe(75);
  });
  it('الأسماء القديمة لسه شغالة، والاستئناف معلوم القيمة نسبي على قيمته (مش × 1.5)', () => {
    expect(calcCourtFee({ known: 'unknown', degree: 'جزئي' }).fee).toBe(5);
    expect(calcCourtFee({ value: 1000, known: 'known', degree: 'استئناف' }).fee).toBe(27.5);
    expect(DEGREES.length).toBe(9);
    expect(FEE_DISCLAIMER).toContain('صندوق الخدمات');
  });
  it('الـ API بيرجع نفس النتيجة', async () => {
    const res = await SELF.fetch('http://x/api/fee-calc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 50000, known: 'known', degree: 'ابتدائي' }) });
    if (res.status === 200) {
      const j = await res.json();
      expect((j.data || j).fee).toBe(57.5);
    } else {
      expect([401]).toContain(res.status); // لو الـ endpoint محتاج تسجيل
    }
  });
});
