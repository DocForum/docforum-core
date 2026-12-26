// Property tests for referral loop detection (issue #364, PRD §8.1.2).
// The rules come from the ADR/ROADMAP contract, not from the implementation's
// output: a candidate whose target doctor or non-null target specialty repeats
// anywhere in the ancestor chain is flagged with the matching referral in its
// reason; a finite chain within REFERRAL_MAX_HOPS with no repeats is clean.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  evaluateReferralLoop,
  LoopGuardError,
  REFERRAL_MAX_HOPS,
  type ChainNode,
} from '../../src/modules/referrals/loop';

const seed = Number(process.env.PROPERTY_TEST_SEED ?? 424242);
const numRuns = Number(process.env.PROPERTY_TEST_RUNS ?? 300);

const doctor = fc.constantFrom('doc-a', 'doc-b', 'doc-c', 'doc-d', 'doc-e');
const specialty = fc.option(fc.constantFrom('spec-1', 'spec-2', 'spec-3'), { nil: null });

function node(id: string, index: number, patch: Partial<ChainNode> = {}): ChainNode {
  return {
    id,
    referringDoctorId: `ref-${index}`,
    targetDoctorId: `target-${index}`,
    targetSpecialtyId: null,
    parentReferralId: null,
    ...patch,
  };
}

describe('evaluateReferralLoop properties', () => {
  it('always throws when the ancestor chain is longer than the hop limit', () => {
    fc.assert(fc.property(
      fc.integer({ min: REFERRAL_MAX_HOPS, max: REFERRAL_MAX_HOPS + 4 }),
      fc.array(fc.tuple(doctor, doctor, specialty), { minLength: REFERRAL_MAX_HOPS + 4, maxLength: REFERRAL_MAX_HOPS + 4 }),
      (length, fills) => {
        const ancestors: ChainNode[] = Array.from({ length }, (_, index) => {
          const [referringDoctorId, targetDoctorId, targetSpecialtyId] = fills[index]!;
          return node(`hop-${index}`, index, { referringDoctorId, targetDoctorId, targetSpecialtyId });
        });
        const candidate = {
          referringDoctorId: 'candidate-referrer',
          targetDoctorId: 'candidate-target',
          targetSpecialtyId: 'candidate-specialty',
        };
        expect(() => evaluateReferralLoop(ancestors, candidate)).toThrow(LoopGuardError);
        try {
          evaluateReferralLoop(ancestors, candidate);
        } catch (error) {
          expect((error as Error).message).toContain(`maximum of ${REFERRAL_MAX_HOPS} hops`);
        }
      },
    ), { seed, numRuns });
  });

  it('throws when the bounded walk still has a parent beyond the last hop', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: REFERRAL_MAX_HOPS - 1 }),
      fc.boolean(),
      (length, candidateSpecialtyPresent) => {
        const ancestors: ChainNode[] = Array.from({ length }, (_, index) =>
          node(`hop-${index}`, index),
        );
        ancestors[ancestors.length - 1] = node(`hop-${ancestors.length - 1}`, ancestors.length - 1, {
          parentReferralId: 'older-referral',
        });
        const candidate = {
          referringDoctorId: 'candidate-referrer',
          targetDoctorId: 'candidate-target',
          targetSpecialtyId: candidateSpecialtyPresent ? 'candidate-specialty' : null,
        };
        expect(() => evaluateReferralLoop(ancestors, candidate)).toThrow(LoopGuardError);
      },
    ), { seed: seed + 1, numRuns });
  });

  it('never flags a finite chain with no doctor or specialty repeat', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: REFERRAL_MAX_HOPS - 1 }),
      fc.array(fc.boolean(), { minLength: REFERRAL_MAX_HOPS, maxLength: REFERRAL_MAX_HOPS }),
      fc.boolean(),
      (length, specialtyPresent, candidateSpecialtyPresent) => {
        const ancestors: ChainNode[] = Array.from({ length }, (_, index) =>
          node(`hop-${index}`, index, {
            referringDoctorId: `doc-${index * 2}`,
            targetDoctorId: `doc-${index * 2 + 1}`,
            targetSpecialtyId: specialtyPresent[index] ? `spec-${index}` : null,
          }),
        );
        const candidate = {
          referringDoctorId: 'candidate-referrer',
          targetDoctorId: 'candidate-target',
          targetSpecialtyId: candidateSpecialtyPresent ? 'candidate-specialty' : null,
        };
        expect(evaluateReferralLoop(ancestors, candidate)).toEqual({ flagged: false, reason: null });
      },
    ), { seed: seed + 2, numRuns });
  });

  it('flags any repeated target doctor or specialty and names the matching hop', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: REFERRAL_MAX_HOPS - 1 }),
      fc.integer({ min: 0, max: REFERRAL_MAX_HOPS - 2 }),
      fc.constantFrom('doctor-target', 'doctor-referrer', 'specialty'),
      (length, hopIndex, repeatKind) => {
        const ancestors: ChainNode[] = Array.from({ length }, (_, index) =>
          node(`referral-${index}`, index, {
            referringDoctorId: `doc-${index * 2}`,
            targetDoctorId: `doc-${index * 2 + 1}`,
            targetSpecialtyId: repeatKind === 'specialty' ? `spec-${index}` : null,
          }),
        );
        const matching = ancestors[Math.min(hopIndex, ancestors.length - 1)]!;
        const candidate =
          repeatKind === 'doctor-target'
            ? { referringDoctorId: 'candidate-referrer', targetDoctorId: matching.targetDoctorId, targetSpecialtyId: null }
            : repeatKind === 'doctor-referrer'
              ? { referringDoctorId: 'candidate-referrer', targetDoctorId: matching.referringDoctorId, targetSpecialtyId: null }
              : {
                  referringDoctorId: 'candidate-referrer',
                  targetDoctorId: 'candidate-target',
                  targetSpecialtyId: matching.targetSpecialtyId,
                };

        const result = evaluateReferralLoop(ancestors, candidate);
        expect(result.flagged).toBe(true);
        expect(result.reason).toContain(matching.id);
      },
    ), { seed: seed + 3, numRuns });
  });

  it('does not treat null target specialties as a specialty repeat', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: REFERRAL_MAX_HOPS - 1 }),
      fc.boolean(),
      (length, candidateSpecialtyPresent) => {
        const ancestors: ChainNode[] = Array.from({ length }, (_, index) =>
          node(`hop-${index}`, index, {
            referringDoctorId: `doc-${index * 2}`,
            targetDoctorId: `doc-${index * 2 + 1}`,
            targetSpecialtyId: null,
          }),
        );
        const candidate = {
          referringDoctorId: 'candidate-referrer',
          targetDoctorId: 'candidate-target',
          targetSpecialtyId: candidateSpecialtyPresent ? 'shared-specialty' : null,
        };
        expect(evaluateReferralLoop(ancestors, candidate)).toEqual({ flagged: false, reason: null });
      },
    ), { seed: seed + 4, numRuns });
  });
});
