import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ATTACHMENT_CONTENT_TYPES,
  sniffAttachmentContentType,
  stripImageMetadata,
  type AllowedAttachmentContentType,
} from '../../src/utils/image-metadata';

// Seeded so a failure reproduces exactly. The default run stays short for
// `npm test`; set IMAGE_METADATA_FUZZ_RUNS (and optionally
// IMAGE_METADATA_FUZZ_SEED) for a longer nightly run.
const DEFAULT_SEED = 20261221;
const parsePositiveInt = (raw: string | undefined, fallback: number) => {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};
const SEED = parsePositiveInt(process.env.IMAGE_METADATA_FUZZ_SEED, DEFAULT_SEED);
const RUNS = parsePositiveInt(process.env.IMAGE_METADATA_FUZZ_RUNS, 300);

/** Minimal valid JPEG container: SOI, APP0, APP1/EXIF, COM, DQT, SOS + scan, EOI. */
function jpegWithExif(): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const exifPayload = Buffer.from('Exif\0\0GPSLatitude=51.5', 'latin1');
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1]),
    Buffer.from([(exifPayload.length + 2) >> 8, (exifPayload.length + 2) & 0xff]),
    exifPayload,
  ]);
  const commentPayload = Buffer.from('private note', 'latin1');
  const comment = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from([(commentPayload.length + 2) >> 8, (commentPayload.length + 2) & 0xff]),
    commentPayload,
  ]);
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x04, 0x00, 0x00]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, comment, dqt, sos, eoi]);
}

function pngWithChunks(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    signature,
    chunk('IHDR', Buffer.alloc(13)),
    chunk('eXIf', Buffer.from('GPSLatitude=51.5')),
    chunk('tEXt', Buffer.from('Comment\0private')),
    chunk('IDAT', Buffer.from([0x01, 0x02, 0x03])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Invariants every input must satisfy for both exported functions:
 * - they never throw;
 * - stripping never grows the buffer;
 * - when the bytes sniff as the declared type, the stripped output still
 *   sniffs as that same type.
 */
function checkInvariants(input: Buffer, declared: AllowedAttachmentContentType) {
  // Any throw from either function fails the test outright.
  const sniffed = sniffAttachmentContentType(input);
  const output = stripImageMetadata(input, declared);

  expect(output.length).toBeLessThanOrEqual(input.length);
  if (sniffed === declared) {
    expect(sniffAttachmentContentType(output)).toBe(declared);
  }
}

describe('image-metadata fuzz invariants (issue #531)', () => {
  const contentTypeArb = fc.constantFrom<AllowedAttachmentContentType>(
    ...ALLOWED_ATTACHMENT_CONTENT_TYPES,
  );

  it('never throws, never grows the buffer and preserves valid types for random bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 2048 }), contentTypeArb, (bytes, declared) => {
        checkInvariants(Buffer.from(bytes), declared);
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });

  it('handles truncated real JPEG and PNG images at every cut point', () => {
    const jpeg = jpegWithExif();
    const png = pngWithChunks();

    fc.assert(
      fc.property(
        fc.constantFrom(
          { buffer: jpeg, type: 'image/jpeg' as const },
          { buffer: png, type: 'image/png' as const },
        ),
        fc.integer({ min: 0, max: Math.max(jpeg.length, png.length) }),
        ({ buffer, type }, cut) => {
          checkInvariants(buffer.subarray(0, Math.min(cut, buffer.length)), type);
        },
      ),
      { seed: SEED, numRuns: RUNS },
    );
  });

  it('handles corrupted JPEG segment and PNG chunk lengths', () => {
    const jpeg = jpegWithExif();
    const png = pngWithChunks();

    fc.assert(
      fc.property(
        fc.constantFrom<'image/jpeg' | 'image/png'>('image/jpeg', 'image/png'),
        fc.integer({ min: 2, max: jpeg.length - 2 }),
        fc.integer({ min: 0, max: 65535 }),
        fc.integer({ min: 8, max: png.length - 4 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (type, jpegOffset, jpegLength, pngOffset, pngLength) => {
          const corruptedJpeg = Buffer.from(jpeg);
          corruptedJpeg.writeUInt16BE(jpegLength, jpegOffset);
          checkInvariants(corruptedJpeg, 'image/jpeg');

          const corruptedPng = Buffer.from(png);
          corruptedPng.writeUInt32BE(pngLength, pngOffset);
          checkInvariants(corruptedPng, 'image/png');

          checkInvariants(corruptedJpeg, type);
        },
      ),
      { seed: SEED, numRuns: RUNS },
    );
  });

  it('exercises short byte prefixes that still match a magic signature', () => {
    const prefixes = [
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('%PDF-'),
    ];

    for (const prefix of prefixes) {
      for (const type of ALLOWED_ATTACHMENT_CONTENT_TYPES) {
        checkInvariants(prefix, type);
      }
    }
  });
});
