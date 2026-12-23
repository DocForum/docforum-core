import { describe, expect, it } from 'vitest';
import { HttpError } from '../../src/http-error';
import { encodeAuditCursor, decodeAuditCursor } from '../../src/modules/audit/services';
import {
  encodeConsultationCursor,
  decodeConsultationCursor,
} from '../../src/modules/consultations/services';
import { encodeQueueCursor, decodeQueueCursor } from '../../src/modules/doctors/services';
import {
  encodeCursor as encodeNotificationCursor,
  decodeCursor as decodeNotificationCursor,
} from '../../src/modules/notifications/services';
import {
  encodeEscrowEventsCursor,
  decodeEscrowEventsCursor,
} from '../../src/modules/payments/services/escrow-events';
import { encodePaymentCursor, decodePaymentCursor } from '../../src/modules/payments/services';
import { encodeIncomingCursor, decodeIncomingCursor } from '../../src/modules/referrals/services';
import {
  encodeCursor as encodeUserCursor,
  decodeCursor as decodeUserCursor,
} from '../../src/modules/users/services';

const MALFORMED_CURSORS: Array<{ label: string; value: string }> = [
  { label: 'empty', value: '' },
  { label: 'not base64url', value: '!!!not-base64url!!!' },
  { label: 'no separator', value: Buffer.from('2026-01-01T00:00:00.000Z', 'utf8').toString('base64url') },
  { label: 'bad date', value: Buffer.from('not-a-date|abc-123', 'utf8').toString('base64url') },
  { label: 'valid date but empty id', value: Buffer.from('2026-01-01T00:00:00.000Z|', 'utf8').toString('base64url') },
  { label: 'very long', value: 'a'.repeat(5000) },
];

describe('keyset cursor codecs (issue #550)', () => {
  const sampleDate = new Date('2026-06-15T12:30:45.123Z');
  const sampleId = '01900000-0000-7000-8000-000000000001';

  const createdAtCodecs: Array<{
    name: string;
    encode: (row: { createdAt: Date; id: string }) => string;
    decode: (cursor: string) => { createdAt: Date; id: string };
  }> = [
    { name: 'audit', encode: encodeAuditCursor, decode: decodeAuditCursor },
    { name: 'consultations', encode: encodeConsultationCursor, decode: decodeConsultationCursor },
    { name: 'doctors', encode: encodeQueueCursor, decode: decodeQueueCursor },
    { name: 'notifications', encode: encodeNotificationCursor, decode: decodeNotificationCursor },
    { name: 'payments', encode: encodePaymentCursor, decode: decodePaymentCursor },
    { name: 'referrals', encode: encodeIncomingCursor, decode: decodeIncomingCursor },
    { name: 'users', encode: encodeUserCursor, decode: decodeUserCursor },
  ];

  for (const codec of createdAtCodecs) {
    describe(codec.name, () => {
      it('round-trips a valid cursor', () => {
        const encoded = codec.encode({ createdAt: sampleDate, id: sampleId });
        const decoded = codec.decode(encoded);
        expect(decoded.createdAt.toISOString()).toBe(sampleDate.toISOString());
        expect(decoded.id).toBe(sampleId);
      });

      for (const bad of MALFORMED_CURSORS) {
        it(`rejects ${bad.label} cursor with 400 INVALID_CURSOR`, () => {
          expect(() => codec.decode(bad.value)).toThrowError(HttpError);
          try {
            codec.decode(bad.value);
          } catch (err) {
            expect(err).toBeInstanceOf(HttpError);
            expect((err as HttpError).status).toBe(400);
            expect((err as HttpError).code).toBe('INVALID_CURSOR');
          }
        });
      }
    });
  }

  describe('payments/escrow-events', () => {
    it('round-trips a valid cursor', () => {
      const encoded = encodeEscrowEventsCursor({ detectedAt: sampleDate, id: sampleId });
      const decoded = decodeEscrowEventsCursor(encoded);
      expect(decoded.detectedAt.toISOString()).toBe(sampleDate.toISOString());
      expect(decoded.id).toBe(sampleId);
    });

    for (const bad of MALFORMED_CURSORS) {
      it(`rejects ${bad.label} cursor with 400 INVALID_CURSOR`, () => {
        expect(() => decodeEscrowEventsCursor(bad.value)).toThrowError(HttpError);
        try {
          decodeEscrowEventsCursor(bad.value);
        } catch (err) {
          expect(err).toBeInstanceOf(HttpError);
          expect((err as HttpError).status).toBe(400);
          expect((err as HttpError).code).toBe('INVALID_CURSOR');
        }
      });
    }
  });
});
