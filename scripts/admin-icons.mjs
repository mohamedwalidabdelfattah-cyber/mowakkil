// scripts/admin-icons.mjs — أيقونات لوحة الإدارة (مختلفة عن أيقونة تطبيق المكاتب: إطار دهبي + شريط «إدارة»)
// node scripts/admin-icons.mjs
import sharp from 'sharp';
import fs from 'node:fs';

const SRC = 'web/assets/app/icon-512.png';
const OUT = 'admin/icons';
fs.mkdirSync(OUT, { recursive: true });

async function make(size, { maskable = false } = {}) {
  const pad = maskable ? Math.round(size * 0.12) : 0;
  const inner = size - pad * 2;
  const logo = await sharp(SRC).resize(Math.round(inner * 0.78)).png().toBuffer();
  const band = Math.round(inner * 0.24);
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6D77A"/><stop offset="1" stop-color="#B8860B"/></linearGradient></defs>
    <rect width="${size}" height="${size}" rx="${maskable ? 0 : size * 0.22}" fill="url(#g)"/>
    <rect x="${pad + inner * 0.06}" y="${pad + inner * 0.06}" width="${inner * 0.88}" height="${inner * 0.88}" rx="${inner * 0.18}" fill="#1A1203"/>
    <rect x="${pad + inner * 0.06}" y="${pad + inner * 0.94 - band}" width="${inner * 0.88}" height="${band}" fill="#D4AF37"/>
    <text x="${size / 2}" y="${pad + inner * 0.94 - band * 0.28}" font-family="Segoe UI, Tahoma, Arial" font-weight="700" font-size="${band * 0.62}" fill="#1A1203" text-anchor="middle" direction="rtl">إدارة</text>
  </svg>`;
  const top = Math.round(pad + inner * 0.1);
  return sharp(Buffer.from(svg))
    .composite([{ input: await sharp(logo).resize(Math.round(inner * 0.6)).toBuffer(), top, left: Math.round((size - inner * 0.6) / 2) }])
    .png().toBuffer();
}

for (const [name, size, opt] of [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180], ['maskable-512.png', 512, { maskable: true }]]) {
  fs.writeFileSync(`${OUT}/${name}`, await make(size, opt));
  console.log('✓', name);
}
// favicon SVG صغير
fs.writeFileSync(`${OUT}/icon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#D4AF37"/><rect x="5" y="5" width="54" height="54" rx="11" fill="#1A1203"/><text x="32" y="44" font-family="Tahoma,Arial" font-weight="700" font-size="34" fill="#F6D77A" text-anchor="middle">م</text></svg>`);
