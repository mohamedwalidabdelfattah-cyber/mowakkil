// worker/services/fee-calc.js — نفس محرك الشاشة (web/js/court-fees.js) عشان النتيجة واحدة في كل حتة
import { calcCourtFee } from '../../web/js/court-fees.js';

export function calcFee(input) {
  return calcCourtFee(input || {});
}
