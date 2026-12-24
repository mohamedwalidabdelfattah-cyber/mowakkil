// tests/small-tools.test.js — التفقيط والهجري والمدة والفوائد ومستحقات العامل
import { describe, it, expect } from 'vitest';
import { numberToArabicWords as w, tafqeet, toHijri, fromHijri, durationYMD, legalInterest, workerDues } from '../web/js/small-tools.js';

describe('التفقيط', () => {
  it('أرقام', () => {
    expect(w(0)).toBe('صفر');
    expect(w(21)).toBe('واحد وعشرون');
    expect(w(115)).toBe('مائة وخمسة عشر');
    expect(w(2500)).toBe('ألفان وخمسمائة');
    expect(w(3000)).toBe('ثلاثة آلاف');
    expect(w(11000)).toBe('أحد عشر ألف');
    expect(w(1250000)).toBe('مليون ومائتان وخمسون ألف');
    expect(w(2000000001)).toBe('ملياران وواحد');
  });
  it('مبلغ بالقروش', () => {
    expect(tafqeet(1200.5)).toBe('فقط ألف ومائتان جنيه مصري وخمسون قرشاً لا غير');
    expect(tafqeet(0.25)).toBe('فقط خمسة وعشرون قرشاً لا غير');
    expect(tafqeet(10)).toBe('فقط عشرة جنيه مصري لا غير');
  });
});

describe('الهجري والمدة', () => {
  it('ميلادي ↔ هجري (أم القرى) رايح جاي', () => {
    const h = toHijri('2025-03-01'); // 1 رمضان 1446
    expect(h).toEqual({ y: 1446, m: 9, d: 1 });
    expect(fromHijri(1446, 9, 1)).toBe('2025-03-01');
    for (const iso of ['2000-01-01', '2026-12-24', '1990-07-15']) {
      const x = toHijri(iso);
      expect(fromHijri(x.y, x.m, x.d)).toBe(iso);
    }
    expect(fromHijri(1446, 13, 1)).toBe(null);
  });
  it('المدة بالسنين والشهور والأيام', () => {
    expect(durationYMD('1990-05-20', '2026-12-24')).toMatchObject({ y: 36, m: 7, d: 4 });
    expect(durationYMD('2026-01-31', '2026-03-01')).toMatchObject({ y: 0, m: 1, d: 1 });
  });
});

describe('الفوائد ومستحقات العامل', () => {
  it('م 226: 4% مدني و5% تجاري، فوائد بسيطة', () => {
    const r = legalInterest({ principal: 100000, from: '2025-01-01', to: '2026-01-01' });
    expect([r.days, r.rate, r.interest, r.total]).toEqual([365, 4, 4000, 104000]);
    expect(legalInterest({ principal: 100000, from: '2025-01-01', to: '2026-01-01', kind: 'commercial' }).interest).toBe(5000);
  });
  it('م 227: المتفق عليه ما يزيدش عن 7%، وم 232: مجموع الفوائد ما يزيدش عن رأس المال', () => {
    const r = legalInterest({ principal: 1000, from: '2000-01-01', to: '2026-01-01', agreedRate: 10 });
    expect([r.rate, r.interest, r.capped, !!r.note]).toEqual([7, 1000, true, true]);
  });
  it('مستحقات العامل بالأرقام المدخلة', () => {
    const r = workerDues({ wage: 6000, unpaidMonths: 2, leaveDays: 15, compMonths: 4 });
    expect([r.dailyWage, r.total]).toEqual([200, 12000 + 3000 + 24000]);
  });
});
