// web/js/id-ocr.js — «املا من صورة البطاقة»: الصورة بتتقري جوه المتصفح على جهاز المحامي.
// المكتبة وملف اللغة العربي على موقعنا (/vendor/ocr) ومش بيتحمّلوا غير لما الزرار يتداس.
// الصورة مش بتتبعت لأي سيرفر ومش بتتحفظ: بتتصغّر على canvas في الذاكرة، وتتقري، وبعدين تتشال.
import { parseIdText } from './id-parse.js';

const BASE = '/vendor/ocr';
export const OCR_DOWNLOAD_MB = 5.5; // تقريباً أول مرة (المكتبة + العربي)، وبعدها من الجهاز

// تصغير + رمادي + تباين، عشان القراءة تبقى أدق وأسرع
async function prepare(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.filter = 'grayscale(1) contrast(1.4)';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

/**
 * @param {File} file صورة البطاقة (الوش)
 * @param {(p: { status: string, progress: number }) => void} onProgress
 */
export async function readIdCard(file, onProgress = () => {}) {
  if (!file || !/^image\//.test(file.type)) throw new Error('اختار صورة للبطاقة');
  onProgress({ status: 'بحمّل أداة القراءة', progress: 0 });
  const lib = await import(`${BASE}/tesseract.esm.min.js`);
  const createWorker = lib.createWorker || lib.default?.createWorker;
  const canvas = await prepare(file);
  const worker = await createWorker('ara', 1, {
    workerPath: `${BASE}/worker.min.js`, corePath: `${BASE}/core/`, langPath: `${BASE}/lang`,
    workerBlobURL: false, gzip: true,
    logger: m => onProgress({ status: m.status === 'recognizing text' ? 'بقرا البطاقة' : 'بحمّل أداة القراءة', progress: m.progress || 0 }),
  });
  try {
    const { data } = await worker.recognize(canvas);
    let res = parseIdText(data.text);
    // الأرقام بتتقري أضعف من الحروف: لو الرقم القومي مطلعش سليم، قراية تانية للجزء اللي تحت بالأرقام بس
    if (!res.id_info?.valid) {
      await worker.setParameters({ tessedit_char_whitelist: '٠١٢٣٤٥٦٧٨٩0123456789 ', tessedit_pageseg_mode: '6' });
      const h = canvas.height;
      const { data: d2 } = await worker.recognize(canvas, { rectangle: { left: 0, top: Math.round(h * 0.55), width: canvas.width, height: Math.round(h * 0.45) } });
      const r2 = parseIdText(d2.text);
      if (r2.national_id && (r2.id_info?.valid || !res.national_id)) res = { ...res, national_id: r2.national_id, id_info: r2.id_info };
    }
    return { ...res, confidence: Math.round(data.confidence || 0) };
  } finally {
    await worker.terminate().catch(() => {});
    canvas.width = canvas.height = 0; // نفضّي الصورة من الذاكرة
  }
}
