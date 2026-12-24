import { describe, it, expect } from 'vitest';
import { honorificParties, genderize, fillTemplate } from '../web/js/doc-templates-fill.js';
import { TEMPLATES_EG_MORE } from '../web/js/doc-templates-eg-more.js';
import { TEMPLATES_EG } from '../web/js/doc-templates-eg.js';

const ALL = [...TEMPLATES_EG, ...TEMPLATES_EG_MORE];

describe('السيد/السيدة في الصيغ', () => {
  it('المدعية افتراضيها السيدة/، والمدعى عليه السيد/', () => {
    const t = ALL.find(x => honorificParties(x).some(h => h.label === 'المدعية'));
    const hon = honorificParties(t);
    expect(hon.find(h => h.label === 'المدعية').female).toBe(true);
    const out = fillTemplate(genderize(t, Object.fromEntries(hon.map(h => [h.p, h.female]))), {});
    expect(out).toContain('السيدة/');
  });

  it('الأسماء المزدوجة (الطالب/الطالبة) افتراضيها السيد/', () => {
    const t = ALL.find(x => honorificParties(x).some(h => h.label.includes('الطالب/الطالبة')));
    if (t) expect(honorificParties(t).find(h => h.label.includes('الطالب/الطالبة')).female).toBe(false);
  });

  it('من غير اختيار الصيغة زي ما هي بالظبط', () => {
    for (const t of ALL) expect(genderize(t, {}).body).toBe(t.body);
  });

  it('التحويل بيمسك الطرف المختار بس', () => {
    for (const t of ALL) {
      for (const h of honorificParties(t)) {
        const g = genderize(t, { [h.p]: true }).body;
        expect(g).toContain(`السيدة/ {{${h.p}_name}}`);
        for (const o of honorificParties(t).filter(x => x.p !== h.p)) expect(g).toContain(`السيد/ {{${o.p}_name}}`);
      }
    }
  });
});
