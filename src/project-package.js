import {
  MAX_BACKGROUND_DATA_LENGTH,
  MAX_PROJECT_FILE_BYTES,
  normalizeProject,
  serializeProjectJson
} from './project.js';

const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const ZIP_END_SIGNATURE = 0x06054b50;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_ENCRYPTED_FLAG = 0x0001;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const MAX_PACKAGE_ENTRIES = 64;
const MAX_BACKGROUND_RAW_BYTES = Math.ceil(MAX_BACKGROUND_DATA_LENGTH * 0.75);

const ALLOWED_BG_MIMES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp']
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i;
    for (let bit = 0; bit < 8; bit++) {
      v = (v & 1) ? (0xedb88320 ^ (v >>> 1)) : (v >>> 1);
    }
    table[i] = v >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}

function makeBuffer(length) {
  const bytes = new Uint8Array(length);
  return { bytes, view: new DataView(bytes.buffer) };
}

export function isZipBytes(bytes) {
  return Boolean(
    bytes &&
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05)
  );
}

export function isClmFileName(fileName) {
  return /\.clm$/i.test(String(fileName || '').trim());
}

function base64ToBytes(base64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunks = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

function dataUrlToImageAsset(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_BACKGROUND_DATA_LENGTH) return null;
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_BG_MIMES.get(mime);
  if (!ext) return null;
  try {
    return { mime, path: `media/background.${ext}`, bytes: base64ToBytes(match[2]) };
  } catch {
    return null;
  }
}

function bytesToDataUrl(bytes, mime) {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

async function readStreamChunks(readable, maxBytes = Infinity) {
  const reader = readable.getReader();
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value || !value.byteLength) continue;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('This project file is too large to open (maximum 25 MB).');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') {
    return { method: ZIP_METHOD_STORE, data: bytes };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const readPromise = readStreamChunks(cs.readable);
    const writer = cs.writable.getWriter();
    const writePromise = (async () => {
      await writer.write(bytes);
      await writer.close();
    })().catch(() => {});
    const [compressed] = await Promise.all([readPromise, writePromise]);
    return { method: ZIP_METHOD_DEFLATE, data: compressed };
  } catch {
    return { method: ZIP_METHOD_STORE, data: bytes };
  }
}

async function inflateRawWithLimit(compressed, maxBytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser cannot open compressed .clm project files.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const readPromise = readStreamChunks(ds.readable, maxBytes);
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(compressed);
    await writer.close();
  })().catch(() => {});
  const [decompressed] = await Promise.all([readPromise, writePromise]);
  return decompressed;
}

function buildZipArchive(entries, modifiedAt = new Date()) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  const stamp = dosDateTime(modifiedAt);
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const compressed = entry.compressed;

    const local = makeBuffer(30 + name.length);
    local.view.setUint32(0, ZIP_LOCAL_SIGNATURE, true);
    local.view.setUint16(4, 20, true);
    local.view.setUint16(6, ZIP_UTF8_FLAG, true);
    local.view.setUint16(8, entry.method, true);
    local.view.setUint16(10, stamp.time, true);
    local.view.setUint16(12, stamp.date, true);
    local.view.setUint32(14, entry.crc, true);
    local.view.setUint32(18, compressed.length, true);
    local.view.setUint32(22, entry.uncompressedSize, true);
    local.view.setUint16(26, name.length, true);
    local.bytes.set(name, 30);
    localParts.push(local.bytes, compressed);

    const central = makeBuffer(46 + name.length);
    central.view.setUint32(0, ZIP_CENTRAL_SIGNATURE, true);
    central.view.setUint16(4, 20, true);
    central.view.setUint16(6, 20, true);
    central.view.setUint16(8, ZIP_UTF8_FLAG, true);
    central.view.setUint16(10, entry.method, true);
    central.view.setUint16(12, stamp.time, true);
    central.view.setUint16(14, stamp.date, true);
    central.view.setUint32(16, entry.crc, true);
    central.view.setUint32(20, compressed.length, true);
    central.view.setUint32(24, entry.uncompressedSize, true);
    central.view.setUint16(28, name.length, true);
    central.view.setUint32(42, offset, true);
    central.bytes.set(name, 46);
    centralParts.push(central.bytes);

    offset += local.bytes.length + compressed.length;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = makeBuffer(22);
  end.view.setUint32(0, ZIP_END_SIGNATURE, true);
  end.view.setUint16(8, entries.length, true);
  end.view.setUint16(10, entries.length, true);
  end.view.setUint32(12, centralSize, true);
  end.view.setUint32(16, offset, true);

  const archive = new Uint8Array(offset + centralSize + end.bytes.length);
  let pos = 0;
  for (const part of localParts) { archive.set(part, pos); pos += part.length; }
  for (const part of centralParts) { archive.set(part, pos); pos += part.length; }
  archive.set(end.bytes, pos);
  return archive;
}

function readZipEntries(bytes) {
  if (bytes.length < 22) throw new Error('This project file could not be opened.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let pos = bytes.length - 22; pos >= minEocdOffset; pos--) {
    if (view.getUint32(pos, true) === ZIP_END_SIGNATURE) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.length) { eocdOffset = pos; break; }
    }
  }
  if (eocdOffset < 0) throw new Error('This project file could not be opened.');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries < 1 || totalEntries > MAX_PACKAGE_ENTRIES || centralOffset + centralSize > eocdOffset) {
    throw new Error('This project file could not be opened.');
  }

  const decoder = new TextDecoder();
  const entries = new Map();
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > centralOffset + centralSize || view.getUint32(cursor, true) !== ZIP_CENTRAL_SIGNATURE) {
      throw new Error('This project file could not be opened.');
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    if (flags & ZIP_ENCRYPTED_FLAG) throw new Error('Encrypted ZIP files are not supported.');
    if (method !== ZIP_METHOD_STORE && method !== ZIP_METHOD_DEFLATE) {
      throw new Error('Unsupported ZIP compression method.');
    }
    if (cursor + 46 + nameLen + extraLen + commentLen > centralOffset + centralSize) {
      throw new Error('This project file could not be opened.');
    }
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== ZIP_LOCAL_SIGNATURE) {
      throw new Error('This project file could not be opened.');
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > centralOffset) {
      throw new Error('This project file could not be opened.');
    }
    entries.set(name, {
      name,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      data: bytes.subarray(dataStart, dataStart + compressedSize)
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extractZipEntry(entry, maxBytes) {
  if (entry.uncompressedSize > maxBytes) {
    throw new Error('This project file is too large to open (maximum 25 MB).');
  }
  const raw = entry.method === ZIP_METHOD_STORE
    ? entry.data
    : await inflateRawWithLimit(entry.data, maxBytes);
  if (raw.byteLength > maxBytes) {
    throw new Error('This project file is too large to open (maximum 25 MB).');
  }
  if (crc32(raw) !== entry.crc) {
    throw new Error('This project file is corrupted.');
  }
  return raw;
}

export async function createStoredZip(files, modifiedAt = new Date()) {
  const encoder = new TextEncoder();
  const entries = [];
  for (const file of files) {
    const bytes = file.data instanceof Uint8Array
      ? file.data
      : new Uint8Array(await file.data.arrayBuffer());
    entries.push({
      name: file.name,
      method: ZIP_METHOD_STORE,
      crc: crc32(bytes),
      uncompressedSize: bytes.length,
      compressed: bytes
    });
  }
  const archive = buildZipArchive(entries, modifiedAt);
  // Keep Node compatibility where Blob is global in Node 22+
  return new Blob([archive], { type: 'application/zip' });
}

export async function packageProjectBytes(project, modifiedAt = new Date()) {
  const normalized = normalizeProject(project);
  const bgAsset = dataUrlToImageAsset(normalized.stage.backgroundImage);
  let jsonObj = normalized;
  if (bgAsset) {
    jsonObj = {
      ...normalized,
      stage: {
        ...normalized.stage,
        backgroundImage: null
      },
      backgroundAsset: { path: bgAsset.path, mime: bgAsset.mime }
    };
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(jsonObj));
  const { method, data: compressedJson } = await deflateRaw(jsonBytes);
  const entries = [
    {
      name: 'project.json',
      method,
      crc: crc32(jsonBytes),
      uncompressedSize: jsonBytes.length,
      compressed: compressedJson
    }
  ];
  if (bgAsset) {
    entries.push({
      name: bgAsset.path,
      method: ZIP_METHOD_STORE,
      crc: crc32(bgAsset.bytes),
      uncompressedSize: bgAsset.bytes.length,
      compressed: bgAsset.bytes
    });
  }
  return buildZipArchive(entries, modifiedAt);
}

export async function parseProjectBytes(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  if (bytes.byteLength > MAX_PROJECT_FILE_BYTES) {
    throw new Error('This project file is too large to open (maximum 25 MB).');
  }
  if (!isZipBytes(bytes)) {
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error('This file is not valid JSON or a .clm project archive.');
    }
    return normalizeProject(parsed);
  }
  const entries = readZipEntries(bytes);
  const projectEntry = entries.get('project.json');
  if (!projectEntry) throw new Error('This .clm archive is missing project.json.');
  const jsonBytes = await extractZipEntry(projectEntry, MAX_PROJECT_FILE_BYTES);
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(jsonBytes));
  } catch {
    throw new Error('The project data inside this .clm file is corrupted.');
  }
  if (data && typeof data === 'object' && !Array.isArray(data) && data.backgroundAsset !== undefined) {
    const asset = data.backgroundAsset;
    if (
      !asset ||
      typeof asset !== 'object' ||
      typeof asset.path !== 'string' ||
      !/^media\/background\.(png|jpg|jpeg|gif|webp)$/i.test(asset.path) ||
      typeof asset.mime !== 'string' ||
      !ALLOWED_BG_MIMES.has(asset.mime.toLowerCase())
    ) {
      throw new Error('This project file has an invalid background image entry.');
    }
    const assetEntry = entries.get(asset.path);
    if (!assetEntry) throw new Error('This project file is missing its background image.');
    const assetBytes = await extractZipEntry(assetEntry, MAX_BACKGROUND_RAW_BYTES);
    data.stage = {
      ...(data.stage || {}),
      backgroundImage: bytesToDataUrl(assetBytes, asset.mime.toLowerCase())
    };
    delete data.backgroundAsset;
  }
  return normalizeProject(data);
}
