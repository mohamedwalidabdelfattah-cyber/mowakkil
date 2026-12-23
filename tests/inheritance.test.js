// tests/inheritance.test.js — مسائل معروفة من كتب المواريث (القانون 77 لسنة 1943)
import { describe, it, expect } from 'vitest';
import { computeInheritance, fracText, DISCLAIMER } from '../web/js/inheritance.js';

const sh = (r) => Object.fromEntries(r.rows.map(x => [x.key, x.blocked ? 'محجوب' : fracText(x.share)]));
const sumOne = (r) => expect(fracText(r.total)).toBe('1');

describe('حاسبة المواريث', () => {
  it('زوج وأم وأب = العمرية الأولى: الزوج 1/2، الأم ثلث الباقي 1/6، الأب 1/3', () => {
    const r = computeInheritance({ husband: 1, mother: 1, father: 1 });
    expect(sh(r)).toEqual({ husband: '1/2', mother: '1/6', father: '1/3' });
    expect(r.umariyya).toBe(true); sumOne(r);
  });
  it('زوجة وأم وأب = العمرية التانية: الزوجة 1/4، الأم 1/4، الأب 1/2', () => {
    const r = computeInheritance({ wives: 1, mother: 1, father: 1 });
    expect(sh(r)).toEqual({ wives: '1/4', mother: '1/4', father: '1/2' }); sumOne(r);
  });
  it('ابن وبنت: للذكر مثل حظ الأنثيين', () => {
    const r = computeInheritance({ sons: 1, daughters: 1 });
    expect(sh(r)).toEqual({ sons: '2/3', daughters: '1/3' }); sumOne(r);
  });
  it('زوجة وابنين وبنت وأم وأب: أصل 24 وتصحيح', () => {
    const r = computeInheritance({ wives: 1, sons: 2, daughters: 1, mother: 1, father: 1 }, { estate: 120000 });
    const m = sh(r);
    expect(m.wives).toBe('1/8'); expect(m.mother).toBe('1/6'); expect(m.father).toBe('1/6');
    expect(m.sons).toBe('13/30'); expect(m.daughters).toBe('13/120');
    expect(r.rows.find(x => x.key === 'wives').amount).toBe(15000);
    expect(r.corrected % 24).toBe(0); sumOne(r);
  });
  it('العول: زوج وأختين شقيقتين = 6 تعول لـ 7', () => {
    const r = computeInheritance({ husband: 1, fullSisters: 2 });
    expect(r.awl).toBe(true);
    expect(sh(r)).toEqual({ husband: '3/7', fullSisters: '4/7' }); sumOne(r);
  });
  it('المنبرية: زوجة وبنتين وأب وأم = 24 تعول لـ 27', () => {
    const r = computeInheritance({ wives: 1, daughters: 2, father: 1, mother: 1 });
    expect(sh(r)).toEqual({ wives: '1/9', father: '4/27', mother: '4/27', daughters: '16/27' });
    expect(r.base).toBe(27); sumOne(r);
  });
  it('الرد: أم وبنت = الأم 1/4 والبنت 3/4', () => {
    const r = computeInheritance({ mother: 1, daughters: 1 });
    expect(r.radd).toBe(true);
    expect(sh(r)).toEqual({ mother: '1/4', daughters: '3/4' }); sumOne(r);
  });
  it('الرد مع زوج: زوج وبنت = الزوج 1/4 والبنت 3/4 (الزوج مش بيترد عليه)', () => {
    const r = computeInheritance({ husband: 1, daughters: 1 });
    expect(sh(r)).toEqual({ husband: '1/4', daughters: '3/4' }); sumOne(r);
  });
  it('زوجة لوحدها: الربع + الرد عليها، مع تنبيه ذوي الأرحام', () => {
    const r = computeInheritance({ wives: 1 });
    expect(sh(r)).toEqual({ wives: '1' });
    expect(r.warnings.join(' ')).toContain('ذوي أرحام'); sumOne(r);
  });
  it('الحجب: الأب يحجب الإخوة والجد وأم الأب، والابن يحجب ابن الابن', () => {
    const r = computeInheritance({ father: 1, fullBrothers: 2, grandfather: 1, gmFather: 1, sons: 1, sonsSons: 1, mother: 1 });
    const m = sh(r);
    expect(m.fullBrothers).toBe('محجوب'); expect(m.grandfather).toBe('محجوب');
    expect(m.gmFather).toBe('محجوب'); expect(m.sonsSons).toBe('محجوب');
    expect(m.father).toBe('1/6'); expect(m.mother).toBe('1/6'); expect(m.sons).toBe('2/3'); sumOne(r);
  });
  it('الإخوة (حتى المحجوبين) بيردوا الأم للسدس', () => {
    const r = computeInheritance({ mother: 1, father: 1, fullBrothers: 2 });
    expect(sh(r)).toEqual({ father: '5/6', mother: '1/6', fullBrothers: 'محجوب' }); sumOne(r);
  });
  it('بنت وبنت ابن = النصف والسدس تكملة الثلثين، والباقي للعم', () => {
    const r = computeInheritance({ daughters: 1, sonsDaughters: 1, fullUncles: 1 });
    expect(sh(r)).toEqual({ daughters: '1/2', sonsDaughters: '1/6', fullUncles: '1/3' }); sumOne(r);
  });
  it('بنتين يحجبوا بنت الابن، إلا لو معاها ابن ابن يعصبها', () => {
    expect(sh(computeInheritance({ daughters: 2, sonsDaughters: 1, fullUncles: 1 })).sonsDaughters).toBe('محجوب');
    const r = computeInheritance({ daughters: 2, sonsDaughters: 1, sonsSons: 1 });
    expect(sh(r)).toEqual({ daughters: '2/3', sonsSons: '2/9', sonsDaughters: '1/9' }); sumOne(r);
  });
  it('الأخت عصبة مع البنت وبتحجب الأخ لأب', () => {
    const r = computeInheritance({ daughters: 1, fullSisters: 1, patBrothers: 1 });
    expect(sh(r)).toEqual({ daughters: '1/2', fullSisters: '1/2', patBrothers: 'محجوب' }); sumOne(r);
  });
  it('شقيقة وأخت لأب = النصف والسدس، والباقي للعم', () => {
    const r = computeInheritance({ fullSisters: 1, patSisters: 1, fullUncles: 1 });
    expect(sh(r)).toEqual({ fullSisters: '1/2', patSisters: '1/6', fullUncles: '1/3' }); sumOne(r);
  });
  it('أولاد الأم: الثلث بالتساوي، وبيتحجبوا بالفرع الوارث والجد', () => {
    const r = computeInheritance({ uterine: 2, mother: 1, fullUncles: 1 });
    expect(sh(r)).toEqual({ mother: '1/6', uterine: '1/3', fullUncles: '1/2' }); sumOne(r);
    expect(sh(computeInheritance({ uterine: 2, grandfather: 1 })).uterine).toBe('محجوب');
    expect(sh(computeInheritance({ uterine: 2, daughters: 1 })).uterine).toBe('محجوب');
  });
  it('المشتركة (م 10): زوج وأم وأخين لأم وأخ شقيق = الشقيق شريك في الثلث', () => {
    const r = computeInheritance({ husband: 1, mother: 1, uterine: 2, fullBrothers: 1 });
    expect(r.mushtaraka).toBe(true);
    expect(sh(r)).toEqual({ husband: '1/2', mother: '1/6', fullBrothers: '1/9', uterine: '2/9' }); sumOne(r);
  });
  it('الجد مع الإخوة (م 22): الجد مش بيحجب الإخوة وبيقاسمهم كأخ', () => {
    const r = computeInheritance({ grandfather: 1, fullBrothers: 1 });
    expect(sh(r)).toEqual({ grandfather: '1/2', fullBrothers: '1/2' }); sumOne(r);
    const r2 = computeInheritance({ grandfather: 1, fullBrothers: 1, fullSisters: 1 });
    expect(sh(r2)).toEqual({ grandfather: '2/5', fullBrothers: '2/5', fullSisters: '1/5' }); sumOne(r2);
    expect(r2.warnings.join(' ')).toContain('م 22');
  });
  it('الجد مع إخوة كتير: ما يقلش عن السدس', () => {
    const r = computeInheritance({ grandfather: 1, fullBrothers: 3, husband: 1, mother: 1 });
    // الباقي بعد الزوج 1/2 والأم 1/6 = 1/3؛ المقاسمة = 1/12 < 1/6 → السدس
    const m = sh(r);
    expect(m.grandfather).toBe('1/6'); expect(m.fullBrothers).toBe('1/6'); sumOne(r);
  });
  it('الجد مع أخت شقيقة من غير ذكور: الأخت بفرضها والجد الباقي (زوج وأم وجد وأخت = عول لـ 9)', () => {
    const r = computeInheritance({ husband: 1, mother: 1, grandfather: 1, fullSisters: 1 });
    expect(sh(r)).toEqual({ husband: '1/3', mother: '2/9', grandfather: '1/9', fullSisters: '1/3' });
    expect(r.base).toBe(9); sumOne(r);
  });
  it('العصبات البعيدة بالترتيب: ابن الأخ الشقيق قبل العم', () => {
    const r = computeInheritance({ wives: 1, fullNephews: 2, fullUncles: 1 });
    expect(sh(r)).toEqual({ wives: '1/4', fullNephews: '3/4', fullUncles: 'محجوب' }); sumOne(r);
  });
  it('أخطاء الإدخال والتنبيه الثابت', () => {
    expect(computeInheritance({ husband: 1, wives: 1 }).ok).toBe(false);
    expect(computeInheritance({}).ok).toBe(false);
    expect(computeInheritance({ husband: 1 }, { deceasedSex: 'm' }).ok).toBe(false);
    expect(computeInheritance({ wives: 9, sons: -3 }).rows.find(x => x.key === 'wives').count).toBe(4);
    expect(DISCLAIMER).toContain('مش فتوى');
  });
  it('مجموع الأنصبة دايماً 1 في مسائل عشوائية', () => {
    const keys = ['husband', 'wives', 'father', 'mother', 'grandfather', 'gmMother', 'gmFather', 'sons', 'daughters', 'sonsSons', 'sonsDaughters', 'fullBrothers', 'fullSisters', 'patBrothers', 'patSisters', 'uterine', 'fullUncles'];
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 400; i++) {
      const inp = {};
      for (const k of keys) if (rnd(3) === 0) inp[k] = k === 'husband' || k === 'father' || k === 'mother' || k === 'grandfather' || k.startsWith('gm') ? 1 : 1 + rnd(3);
      if (inp.husband && inp.wives) delete inp.wives;
      const r = computeInheritance(inp);
      if (!r.ok) continue;
      expect(fracText(r.total)).toBe('1');
      for (const row of r.rows) if (!row.blocked && row.share.n) expect(row.sihaam % row.count).toBe(0);
    }
  });
});
