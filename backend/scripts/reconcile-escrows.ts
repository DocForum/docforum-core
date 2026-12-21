// Escrow funding reconciliation CLI (issue #24).
//
// Funding claims a PaymentIntent `created -> funding` with one conditional
// UPDATE before calling `create_escrow`, and writes `escrowed` after it. A
// crash in between leaves `funding` and an escrow the database never linked.
// Re-calling create_escrow would create a SECOND escrow, so recovery is
// explicit and operator-driven:
//
//   npm run reconcile:escrows
//       Read-only report: claims stuck in `funding` past
//       ESCROW_FUNDING_STALE_AFTER_SECONDS, plus every on-chain escrow the
//       event poller observed with no PaymentIntent referencing it.
//
//   npm run reconcile:escrows -- \
//     --adopt=<paymentIntentId> --escrow-id=<id> --contract-id=<C...> [--confirm]
//       Attach an observed escrow to a stuck claim (funding -> escrowed).
//
//   npm run reconcile:escrows -- --abandon=<paymentIntentId> [--confirm]
//       Release a claim the operator has confirmed never reached the chain
//       (funding -> created, fundable again).
//
// Mutations do nothing without `--confirm`; the script prints what it WOULD
// do instead. No secret, key or patient identifier is printed — ids and
// amounts only (same rule as scripts/create-admin.mjs).
//
// Issue #529: the argument parsing and dispatch are exported as
// `runReconcileEscrows`, with the prisma disconnect and the payment service
// calls injectable, so the CLI can be unit-tested without a database.
import { prisma } from '../src/db/prisma-client.js';
import {
  abandonStuckFundingClaim,
  adoptObservedEscrow,
  reportStuckFundingClaims,
} from '../src/modules/payments/services/index.js';

export interface ReconcileEscrowsDeps {
  prisma: { $disconnect: () => Promise<void> };
  reportStuckFundingClaims: typeof reportStuckFundingClaims;
  adoptObservedEscrow: typeof adoptObservedEscrow;
  abandonStuckFundingClaim: typeof abandonStuckFundingClaim;
}

export const defaultReconcileEscrowsDeps: ReconcileEscrowsDeps = {
  prisma,
  reportStuckFundingClaims,
  adoptObservedEscrow,
  abandonStuckFundingClaim,
};

function argValue(argv: string[], name: string): string | undefined {
  const flagged = argv.find((arg) => arg.startsWith(`--${name}=`));
  if (flagged) return flagged.slice(name.length + 3);
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

/**
 * Run one CLI invocation. Throws with an operator-facing message on invalid
 * arguments; the CLI wrapper prints it and exits non-zero. `print` receives
 * only the lines the operator should see (ids and amounts, never secrets).
 */
export async function runReconcileEscrows(
  argv: string[],
  print: (line: string) => void = console.log,
  deps: ReconcileEscrowsDeps = defaultReconcileEscrowsDeps,
): Promise<void> {
  try {
    const confirmed = argv.includes('--confirm');
    const adoptId = argValue(argv, 'adopt');
    const abandonId = argValue(argv, 'abandon');

    if (adoptId && abandonId) throw new Error('use either --adopt or --abandon, not both.');

    if (adoptId) {
      const escrowId = argValue(argv, 'escrow-id');
      const contractId = argValue(argv, 'contract-id');
      if (!escrowId) throw new Error('--adopt requires --escrow-id.');
      if (!contractId) throw new Error('--adopt requires --contract-id (the id the escrow was observed under).');
      if (!confirmed) {
        print(
          `Would adopt escrow ${escrowId} on ${contractId} for PaymentIntent ${adoptId}. Re-run with --confirm.`,
        );
        return;
      }
      const intent = await deps.adoptObservedEscrow({ paymentIntentId: adoptId, escrowId, contractId });
      print(
        intent
          ? `Adopted escrow ${escrowId} for PaymentIntent ${intent.id} (now ${intent.status}).`
          : 'PaymentIntent changed concurrently — nothing was written.',
      );
      return;
    }

    if (abandonId) {
      if (!confirmed) {
        print(`Would release the funding claim on PaymentIntent ${abandonId}. Re-run with --confirm.`);
        return;
      }
      const intent = await deps.abandonStuckFundingClaim(abandonId);
      print(
        intent
          ? `Released the funding claim on PaymentIntent ${intent.id} (now ${intent.status}).`
          : 'PaymentIntent changed concurrently — nothing was written.',
      );
      return;
    }

    const report = await deps.reportStuckFundingClaims();
    print(
      `Stale funding claims (older than ${report.staleAfterSeconds}s): ${report.stuckClaims.length}`,
    );
    for (const claim of report.stuckClaims) {
      print(
        `  intent ${claim.id}  amount=${claim.amount} ${claim.assetCode}  claimedAt=${claim.fundingStartedAt?.toISOString() ?? 'unknown'}`,
      );
    }
    print(`On-chain escrows with no PaymentIntent: ${report.untrackedEscrows.length}`);
    for (const escrow of report.untrackedEscrows) {
      print(
        `  escrow ${escrow.escrowId}  contract=${escrow.contractId}  ${escrow.eventType}  ledger=${escrow.ledger}  tx=${escrow.txHash ?? 'unknown'}`,
      );
    }
    if (report.stuckClaims.length > 0) {
      print(
        'Resolve each claim with --adopt (escrow exists on-chain) or --abandon (no escrow was created).',
      );
    }
  } finally {
    await deps.prisma.$disconnect();
  }
}

async function cli(): Promise<void> {
  try {
    await runReconcileEscrows(process.argv.slice(2), (line) => console.log(line));
  } catch (err) {
    console.error(`reconcile-escrows: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  void cli();
}
