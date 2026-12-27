'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { getDb } = require('../db');

const MAX_RADIOGRAPH_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const RADIOGRAPH_LIST_COLUMNS = `r.id, r.patient_id, r.type, r.taken_at, r.teeth, r.icd10_id, r.ccam_id,
  r.treatment_plan_id, r.original_path, r.original_filename, r.mime_type, r.file_size, r.notes, r.created_at`;

function toBuffer(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') {
    const raw = value.includes(',') ? value.split(',')[1] : value;
    return Buffer.from(raw, 'base64');
  }
  return null;
}

function decodeDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  return { mimeType: match[1], buffer };
}

function resolveLegacyFile(originalPath) {
  if (!originalPath || typeof originalPath !== 'string') return null;
  if (!originalPath.startsWith('/public/uploads/radiographs/')) return null;
  const filename = path.basename(originalPath);
  if (!filename || filename === '.' || filename === '..') return null;
  const uploadRoot = path.resolve(config.uploadDir);
  const fullPath = path.resolve(uploadRoot, filename);
  if (!fullPath.startsWith(uploadRoot + path.sep) && fullPath !== uploadRoot) return null;
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return null;
  return fullPath;
}

async function loadRadiographImage(id) {
  const radio = await getDb()
    .prepare('SELECT id, mime_type, original_path, image_data FROM radiographs WHERE id = ?')
    .get(id);
  if (!radio) return null;
  const stored = toBuffer(radio.image_data);
  if (stored && stored.length) {
    return {
      buffer: stored,
      mimeType: radio.mime_type || 'application/octet-stream',
      source: 'database',
    };
  }
  const legacyPath = resolveLegacyFile(radio.original_path);
  if (!legacyPath) return null;
  return {
    buffer: fs.readFileSync(legacyPath),
    mimeType: radio.mime_type || 'application/octet-stream',
    source: 'disk',
  };
}

module.exports = {
  MAX_RADIOGRAPH_BYTES,
  ALLOWED_MIME_TYPES,
  RADIOGRAPH_LIST_COLUMNS,
  toBuffer,
  decodeDataUrl,
  resolveLegacyFile,
  loadRadiographImage,
};
