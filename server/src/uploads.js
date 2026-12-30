/**
 * Зураг байршуулах: хэмжээг багасгаж JPEG болгон (Messenger-т хамгийн найдвартай) NAS-ийн data/uploads хавтаст хадгална.
 * Facebook Messenger болон Sheet-д ашиглах тул бүтэн (absolute) URL буцаана.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { config } from './config.js';

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype)) cb(null, true);
    else cb(Object.assign(new Error('Зөвхөн зураг (JPG, PNG, WebP) байршуулна.'), { status: 400 }));
  }
}).single('file');

export async function saveImage(buffer) {
  const name = `${new Date().toISOString().slice(0, 7)}-${crypto.randomBytes(8).toString('hex')}.jpg`;
  let out;
  try {
    out = await sharp(buffer, { failOn: 'error' })
      .rotate() // EXIF чиглэлийг засна
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(config.uploadsDir, name));
  } catch {
    throw Object.assign(new Error('Зургийг уншиж чадсангүй. Өөр файл оролдоно уу.'), { status: 400 });
  }
  return { url: `${config.publicBaseUrl}/uploads/${name}`, width: out.width, height: out.height, size: out.size };
}
