// Issue #529: unit coverage for the escrow reconciliation CLI's argument
// handling and dispatch. Every service call and the prisma disconnect are
// injected, so no database or network is involved.
import { describe, expect, it, vi } from 'vitest';
import { runReconcileEscrows, type ReconcileEscrowsDeps } from '../../scripts/reconcile-escrows.js';

function makeDeps(overrides: {
  report?: unknown;
  adopt?: unknown;
  abandon?: unknown;
} = {}): { deps: ReconcileEscrowsDeps; disconnect: ReturnType<typeof vi.fn>; adopt: ReturnType<typeof vi.fn>; abandon: ReturnType<typeof vi.fn> } {
  const disconnect = vi.fn().mockResolvedValue(undefined);
  const adopt = vi.fn().mockResolvedValue({ id: 'pi-1', status: 'escrowed' });
  const abandon = vi.fn().mockResolvedValue({ id: 'pi-1', status: 'created' });
  const deps = {
    prisma: { $disconnect: disconnect },
    reportStuckFundingClaims: vi.fn().mockResolvedValue(
      overrides.report ?? { staleAfterSeconds: 300, stuckClaims: [], untrackedEscrows: [] },
    ),
    adoptObservedEscrow: adopt,
    abandonStuckFundingClaim: abandon,
  } as unknown as ReconcileEscrowsDeps;
  return { deps, disconnect, adopt, abandon };
}

describe('reconcile-escrows CLI (issue #529)', () => {
  it('reports stale claims and untracked escrows in read-only report mode', async () => {
    const { deps, disconnect, adopt, abandon } = makeDeps({
      report: {
        staleAfterSeconds: 300,
        stuckClaims: [
          {
            id: 'intent-1',
            facilityId: 'facility-1',
            amount: '12345',
            assetCode: 'XLM',
            fundingStartedAt: new Date('2026-01-02T03:04:05.000Z'),
            sorobanContractId: 'Ccontract',
            // Extra fields must never be printed.
            patientEmail: 'patient@example.test',
            secret: 'do-not-print',
          },
        ],
        untrackedEscrows: [
          {
            escrowId: '77',
            contractId: 'Ccontract',
            eventType: 'created',
            txHash: 'tx-hash',
            ledger: 42,
            detectedAt: new Date('2026-01-02T03:04:05.000Z'),
            rawPayload: 'do-not-print',
          },
        ],
      },
    });
    const lines: string[] = [];
    await runReconcileEscrows([], (line) => lines.push(line), deps);

    expect(deps.reportStuckFundingClaims).toHaveBeenCalledOnce();
    expect(adopt).not.toHaveBeenCalled();
    expect(abandon).not.toHaveBeenCalled();
    expect(lines).toEqual([
      'Stale funding claims (older than 300s): 1',
      '  intent intent-1  amount=12345 XLM  claimedAt=2026-01-02T03:04:05.000Z',
      'On-chain escrows with no PaymentIntent: 1',
      '  escrow 77  contract=Ccontract  created  ledger=42  tx=tx-hash',
      'Resolve each claim with --adopt (escrow exists on-chain) or --abandon (no escrow was created).',
    ]);
    const output = lines.join('\n');
    expect(output).not.toContain('patient@example.test');
    expect(output).not.toContain('do-not-print');
    expect(output).not.toContain('facility-1');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('prints the adopt plan and changes nothing without --confirm', async () => {
    const { deps, disconnect, adopt } = makeDeps();
    const lines: string[] = [];
    await runReconcileEscrows(
      ['--adopt=pi-1', '--escrow-id=9', '--contract-id=Ccontract'],
      (line) => lines.push(line),
      deps,
    );

    expect(adopt).not.toHaveBeenCalled();
    expect(lines).toEqual([
      'Would adopt escrow 9 on Ccontract for PaymentIntent pi-1. Re-run with --confirm.',
    ]);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('calls adoptObservedEscrow when --confirm is given', async () => {
    const { deps, disconnect, adopt } = makeDeps();
    const lines: string[] = [];
    await runReconcileEscrows(
      ['--adopt', 'pi-1', '--escrow-id', '9', '--contract-id', 'Ccontract', '--confirm'],
      (line) => lines.push(line),
      deps,
    );

    expect(adopt).toHaveBeenCalledWith({ paymentIntentId: 'pi-1', escrowId: '9', contractId: 'Ccontract' });
    expect(lines).toEqual(['Adopted escrow 9 for PaymentIntent pi-1 (now escrowed).']);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('fails with a clear message when --adopt has no --escrow-id', async () => {
    const { deps, disconnect, adopt } = makeDeps();
    const lines: string[] = [];
    await expect(
      runReconcileEscrows(['--adopt=pi-1', '--contract-id=Ccontract', '--confirm'], (line) => lines.push(line), deps),
    ).rejects.toThrow('--adopt requires --escrow-id.');
    expect(adopt).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('rejects --adopt and --abandon together', async () => {
    const { deps, disconnect, adopt, abandon } = makeDeps();
    const lines: string[] = [];
    await expect(
      runReconcileEscrows(['--adopt=pi-1', '--abandon=pi-2'], (line) => lines.push(line), deps),
    ).rejects.toThrow('use either --adopt or --abandon, not both.');
    expect(lines).toEqual([]);
    expect(adopt).not.toHaveBeenCalled();
    expect(abandon).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
