// tests/id-parse.test.js — الرقم القومي ونص البطاقة (من غير OCR حقيقي)
import { describe, it, expect } from 'vitest';
import { nationalIdInfo, parseIdText, toLatinDigits } from '../web/js/id-parse.js';
import ocrSrc from '../web/js/id-ocr.js?raw';
import parseSrc from '../web/js/id-parse.js?raw';

const T = '2026-12-24';
describe('الرقم القومي', () => {
  it('صحيح: تاريخ الميلاد والمحافظة والنوع', () => {
    expect(nationalIdInfo('29001010112345', T)).toMatchObject({ valid: true, birth_date: '1990-01-01', governorate: 'القاهرة', gender: 'female' });
    expect(nationalIdInfo('30512252101235', T)).toMatchObject({ valid: true, birth_date: '2005-12-25', governorate: 'الجيزة', gender: 'male' });
    expect(nationalIdInfo('٢٩٠٠١٠١٠١١٢٣٤٥', T).valid).toBe(true);
  });
  it('غلط: طول، قرن، تاريخ، تاريخ في المستقبل، محافظة', () => {
    expect(nationalIdInfo('2900101011234', T).valid).toBe(false);
    expect(nationalIdInfo('19001010112345', T).valid).toBe(false);
    expect(nationalIdInfo('29002300112345', T).reason).toContain('تاريخ');
    expect(nationalIdInfo('32901010112345', T).reason).toContain('تاريخ');
    expect(nationalIdInfo('29001019912345', T).reason).toContain('المحافظة');
  });
  it('الأرقام العربي بتتحول', () => expect(toLatinDigits('٠١٢۳')).toBe('0123'));
});

describe('نص البطاقة', () => {
  it('الاسم والعنوان والرقم من نص OCR فيه زبالة', () => {
    const text = `جمهورية مصر العربية\nبطاقة تحقيق الشخصية\nمنى\nأحمد علي حسن\n12 ش التحرير\nالدقي - الجيزة\n| ٢٩٠ ٠١٠١ ٠١١٢ ٣٤٥ |\nABC123`;
    const r = parseIdText(text, T);
    expect(r).toMatchObject({ name: 'منى أحمد علي حسن', address: '12 ش التحرير، الدقي - الجيزة', national_id: '29001010112345' });
    expect(r.id_info.governorate).toBe('القاهرة');
  });
  it('صورة وحشة: بيرجع فاضي بدل ما يخمّن', () => {
    const r = parseIdText('xx ## 12\n~~~', T);
    expect([r.name, r.national_id, r.id_info]).toEqual(['', '', null]);
  });
});

describe('الخصوصية', () => {
  it('أداة القراءة مفيهاش fetch ولا رفع للصورة، والمكتبة من موقعنا بس', () => {
    const src = ocrSrc + parseSrc;
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|apiJson|uploadDocument|localStorage|indexedDB/);
    expect(src).not.toMatch(/https?:\/\//);
    expect(src).toContain("const BASE = '/vendor/ocr'");
  });
});
