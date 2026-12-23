// tests/doc-templates.test.js — مكتبة الصيغ: البنية + التعبئة (من غير DOM ومن غير شبكة)
import { describe, it, expect } from 'vitest';
// لقطة المكتبة الحية (الاختبارات بتشتغل جوه workers فمفيش fs: بنستورد الـ JSON مباشرة)
import SNAPSHOT from '../scripts/basis-live-snapshot.json';
import { CATEGORIES_EG, TEMPLATES_EG } from '../web/js/doc-templates-eg.js';
import { CATEGORIES_EG_MORE, TEMPLATES_EG_MORE } from '../web/js/doc-templates-eg-more.js';
import { CATEGORIES_SA, TEMPLATES_SA } from '../web/js/doc-templates-sa.js';
import { LAW_NAMES } from '../web/js/doc-templates-basis.js';
import { fillTemplate, normAr, matchWords, lawyerFromOffice, DOTS } from '../web/js/doc-templates-fill.js';

const EG = [...TEMPLATES_EG, ...TEMPLATES_EG_MORE];
const EG_CATS = new Set([...CATEGORIES_EG, ...CATEGORIES_EG_MORE].map(c => c.id));

describe('مكتبة الصيغ المصرية', () => {
  it('فيها 150 صيغة على الأقل وكل قسم فيه صيغ', () => {
    expect(EG.length).toBeGreaterThanOrEqual(150);
    for (const c of EG_CATS) expect(EG.some(t => t.cat === c), c).toBe(true);
  });

  it('الأرقام (id) فريدة ومفيش تداخل مع الصيغ السعودية', () => {
    const ids = [...EG, ...TEMPLATES_SA].map(t => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set([...CATEGORIES_EG, ...CATEGORIES_EG_MORE].map(c => c.id)).size)
      .toBe(CATEGORIES_EG.length + CATEGORIES_EG_MORE.length);
  });

  it('كل صيغة ليها قسم صحيح وعنوان ووصف، وكل {{خانة}} متعرفة ومستخدمة', () => {
    for (const t of EG) {
      expect(EG_CATS.has(t.cat), t.id).toBe(true);
      expect(t.title && t.desc && t.body, t.id).toBeTruthy();
      const keys = t.fields.map(f => f.k);
      expect(new Set(keys).size, `${t.id} خانات متكررة`).toBe(keys.length);
      const used = new Set([...t.body.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]));
      for (const k of used) expect(keys, `${t.id}: {{${k}}}`).toContain(k);
      for (const k of keys) expect(used.has(k), `${t.id}: ${k} مش مستخدمة`).toBe(true);
      expect(t.body).not.toMatch(/\$\{|undefined|\[object/);
    }
  });

  it('الصيغ الجديدة كلها «مسودة تحتاج مراجعة» وسندها بقانون معروف ورقم مادة صحيح', () => {
    for (const t of TEMPLATES_EG_MORE) {
      expect(t.status, t.id).toBe('review');
      for (const b of t.basis || []) {
        expect(LAW_NAMES[b[0]], `${t.id} ${b}`).toBeTruthy();
        expect(Number.isInteger(b[1]) && b[1] > 0, `${t.id} ${b}`).toBe(true);
      }
    }
  });

  it('فيها 400 صيغة على الأقل (الهدف: أكتر من ميزان برو 373)', () => {
    expect(EG.length).toBeGreaterThanOrEqual(400);
  });

  it('سند القوانين اللي مش في ملف المواد (أحوال شخصية/عمل/إجراءات جنائية/مستهلك) موجود في لقطة المكتبة الحية ومش ملغي', () => {
    const snap = SNAPSHOT.laws;
    const SNAP_ONLY = ['ps1920', 'ps1929', 'ps2000', 'famcourts', 'labor', 'crimproc', 'consumer'];
    let n = 0;
    for (const t of EG) for (const [law, art] of t.basis || []) {
      if (!SNAP_ONLY.includes(law)) continue;
      const a = snap[law]?.articles?.[String(art)];
      expect(a, `${t.id}: م ${art} ${law}`).toBeTruthy();
      expect(['repealed', 'unofficial'], `${t.id}: م ${art} ${law}`).not.toContain(a.status);
      n++;
    }
    expect(n).toBeGreaterThan(50);
    // القوانين اللي أسماؤها قريبة من قوانين تانية بتتطابق بالاسم بالظبط
    for (const k of SNAP_ONLY) expect(LAW_NAMES[k].exact, k).toBe(snap[k].law_name);
  });

  it('مفيش حروف مكسورة (encoding) في نصوص الصيغ', () => {
    for (const t of EG) expect(t.title + t.desc + t.body, t.id).not.toMatch(/[\uFFFD]|Ø|Ù[\u0080-\u00BF]/);
  });

  it('الإجراءات الجنائية بتشاور على القانون القديم الساري (150 لسنة 1950) مش الجديد', () => {
    expect(LAW_NAMES.crimproc.exact).toBe('قانون الإجراءات الجنائية');
    expect(LAW_NAMES.crimproc.name).toMatch(/150 لسنة 1950/);
  });
});

describe('التعبئة', () => {
  const tpl = { id: 'x', fields: [{ k: 'a', label: 'أ' }, { k: 'b', label: 'ب', optional: true }, { k: 'd', label: 'تاريخ', type: 'date' }, { k: 'n', label: 'رقم', type: 'number' }],
    body: 'أ={{a}}\n{{b}}\n\n\nت={{d}} ن={{n}}' };

  it('الخانة الإجبارية الفاضية نقط، والاختيارية الفاضية بتختفي، والأسطر الفاضية بتتلم', () => {
    const out = fillTemplate(tpl, {});
    expect(out).toContain(`أ=${DOTS}`);
    expect(out).not.toMatch(/\n{3,}/);
    expect(out.split(DOTS).length - 1).toBe(3);
  });

  it('عنوان قبل خانة اختيارية فاضية بيتشال بسطره', () => {
    const t = { id: 'y', fields: [{ k: 'docs', label: 'م', optional: true }, { k: 'a', label: 'أ' }], body: 'قبل\nالمستندات: {{docs}}\nبعد {{a}}' };
    expect(fillTemplate(t, { a: 'x' })).toBe('قبل\n\nبعد x');
    expect(fillTemplate(t, { a: 'x', docs: 'عقد' })).toContain('المستندات: عقد');
  });

  it('اسم المحامي من اسم المكتب من غير تكرار', () => {
    expect(lawyerFromOffice('مكتب الأستاذ محمد علي للمحاماة')).toBe('محمد علي');
    expect(lawyerFromOffice('مكتب الأستاذ/ أحمد حسن المحامي')).toBe('أحمد حسن');
    expect(lawyerFromOffice('أحمد حسن')).toBe('أحمد حسن');
    expect(lawyerFromOffice('')).toBe('');
  });

  it('التاريخ والأرقام بيتنسقوا', () => {
    const out = fillTemplate(tpl, { a: 'س', b: 'ص', d: '2026-12-23', n: '1500000' });
    expect(out).toContain('ت=23/12/2026');
    expect(out).toContain('ن=1,500,000');
    expect(out).toContain('ص');
  });

  it('صيغة حقيقية بتتملي من غير بقايا {{ }}', () => {
    const t = EG.find(x => x.id === 'eg-claim-debt') || EG[0];
    const vals = Object.fromEntries(t.fields.map(f => [f.k, f.type === 'date' ? '2026-01-01' : f.type === 'number' ? '100' : 'قيمة']));
    expect(fillTemplate(t, vals)).not.toMatch(/\{\{|\}\}/);
  });

  it('البحث العربي متسامح في الهمزات والتاء المربوطة', () => {
    expect(normAr('إنذار بالأجرة')).toBe(normAr('انذار بالاجره'));
    expect(normAr('دعوى')).toBe(normAr('دعوي'));
  });

  it('البحث بيلاقي الكلمة لو قبلها حرف جر أو «ال»', () => {
    const hay = normAr('صحيفة دعوى مطالبة بمبلغ مالي دين');
    expect(matchWords(hay, [normAr('بدين')])).toBe(true);
    expect(matchWords(hay, [normAr('المطالبة')])).toBe(true);
    expect(matchWords(hay, [normAr('بالإيجار')])).toBe(false);
    const all = EG.filter(t => matchWords(normAr(t.title + ' ' + t.desc + ' ' + (t.tags || '')), [normAr('خلع')]));
    expect(all.some(t => t.id === 'eg-family-khula')).toBe(true);
  });
});
