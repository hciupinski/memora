import { gzipSync } from 'node:zlib';

function octal(header, offset, length, value) {
  const text = value.toString(8).padStart(length - 1, '0');
  if (text.length >= length) throw new Error('Archive field too large');
  header.write(text, offset, length - 1, 'ascii');
}

// A minimal ustar writer: fixed ordering, owner, timestamps, and modes.
export function createArchive(files) {
  const entries = [...files].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const chunks = [];
  let previous;
  for (const entry of entries) {
    if (
      !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(entry.name) ||
      entry.name.split('/').some((part) => part === '.' || part === '..') ||
      Buffer.byteLength(entry.name) > 100 ||
      entry.name === previous
    )
      throw new Error('Invalid or duplicate archive path');
    if (!Buffer.isBuffer(entry.bytes) || ![0o644, 0o755].includes(entry.mode))
      throw new Error('Invalid archive entry');
    previous = entry.name;
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, 'ascii');
    octal(header, 100, 8, entry.mode);
    octal(header, 108, 8, 0);
    octal(header, 116, 8, 0);
    octal(header, 124, 12, entry.bytes.length);
    octal(header, 136, 12, 0);
    header.fill(32, 148, 156);
    header.write('0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    octal(header, 148, 8, checksum);
    chunks.push(header, entry.bytes, Buffer.alloc((512 - (entry.bytes.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 });
}
