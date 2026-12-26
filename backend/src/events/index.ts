import type { OutboxEvent, Prisma } from '@prisma/client';
import { z } from 'zod';
import { config } from '../config';
import { prisma } from '../db/prisma-client';
import { HttpError } from '../http-error';
import * as auditService from '../modules/audit/services';

const uuid = z.string().uuid();

const orderPayload = z
	.object({ orderType: z.enum(['prescription', 'lab_order']), orderId: uuid })
	.strict();

export const eventPayloadSchemas = {
	'appointment.booked': z.object({ appointmentId: uuid, patientUserId: uuid }).strict(),
	// Phase 2, issue #61 — the notification hook point for the async thread.
	// `recipientUserId` is null for a dependent profile (no login, #42).
	'consultation.message.created': z
		.object({ consultationId: uuid, messageId: uuid, senderUserId: uuid, recipientUserId: uuid.nullable() })
		.strict(),
	// Issue #442: the patient is told their referral was created. IDs only
	// (notifications are not a PHI surface); `patientUserId` is null for a
	// dependent profile with no login of its own.
	'referral.created': z.object({ referralId: uuid, patientUserId: uuid.nullable() }).strict(),
	// Issues #83/#84: the durable settlement trigger. `fulfilled` asks the
	// payments worker to release the escrow; `rejected`/`expired` ask it to
	// refund. Producers publish only when the order's own state machine says
	// the transition is true (and, for a rejection, that nothing was
	// dispensed), so the worker never has to read another module's tables.
	'order.fulfilled': orderPayload,
	'order.rejected': orderPayload,
	'order.expired': orderPayload,
	'order.expiry_reminder': orderPayload,
	// Issue #444: a prescription or lab order (including a correction) was
	// issued. `patientUserId` is null for a dependent profile with no login.
	'order.issued': z
		.object({ orderType: z.enum(['prescription', 'lab_order']), orderId: uuid, patientUserId: uuid.nullable() })
		.strict(),
	// Issue #443: the patient accepted or declined a referral; the referring
	// doctor is told through `referral_updated`. No decline reason in payload.
	'referral.responded': z
		.object({ referralId: uuid, referringDoctorUserId: uuid, outcome: z.enum(['accepted', 'declined']) })
		.strict(),
	// Issue #445: a lab result was attached. Ids only — the handler resolves
	// the recipients and the result's abnormality from the database.
	'lab.result.attached': z.object({ labResultId: uuid, labOrderId: uuid }).strict(),
} as const;

export type DomainEventType = keyof typeof eventPayloadSchemas;
export type DomainEvent<T extends DomainEventType = DomainEventType> = {
	id: string;
	type: T;
	payload: z.infer<(typeof eventPayloadSchemas)[T]>;
	attempts: number;
};
export type DomainEventHandler<T extends DomainEventType = DomainEventType> = (event: DomainEvent<T>) => Promise<void>;

const handlers = new Map<DomainEventType, DomainEventHandler>();

/** Persist an event using the caller's Prisma transaction; never call a handler here. */
export async function publish<T extends DomainEventType>(
	tx: Prisma.TransactionClient,
	type: T,
	payload: unknown,
): Promise<OutboxEvent> {
	const parsed = eventPayloadSchemas[type].parse(payload);
	return tx.outboxEvent.create({ data: { type, payload: parsed as Prisma.InputJsonValue } });
}

export function registerHandler<T extends DomainEventType>(type: T, handler: DomainEventHandler<T>): () => void {
	if (handlers.has(type)) throw new Error(`Handler already registered for ${type}`);
	handlers.set(type, handler as DomainEventHandler);
	return () => {
		if (handlers.get(type) === handler) handlers.delete(type);
	};
}

export function getHandler(type: string): DomainEventHandler | undefined {
	return handlers.get(type as DomainEventType);
}

export function listDeadLetterEvents(limit = 50) {
	return prisma.outboxEvent.findMany({
		where: { status: 'dead' },
		select: { id: true, type: true, attempts: true, lastError: true, createdAt: true, deadLetteredAt: true },
		orderBy: [{ deadLetteredAt: 'desc' }, { id: 'desc' }],
		take: limit,
	});
}

/**
 * Moves one dead-lettered event back to `pending` (issue #447). The status
 * transition is a conditional UPDATE on `status = 'dead'`, so two admins
 * requeueing at once produce one transition and one audit event. The response
 * selects metadata only — the event payload is never returned.
 */
export async function requeueDeadLetterEvent(id: string, actor: auditService.AuditActor) {
	return prisma.$transaction(async (tx) => {
		const existing = await tx.outboxEvent.findUnique({ where: { id }, select: { id: true } });
		if (!existing) throw new HttpError('OUTBOX_EVENT_NOT_FOUND', 'Outbox event not found.');
		const now = new Date();
		const { count } = await tx.outboxEvent.updateMany({
			where: { id, status: 'dead' },
			data: {
				status: 'pending',
				attempts: 0,
				availableAt: now,
				deadLetteredAt: null,
				lockedAt: null,
				processedAt: null,
				lastError: null,
			},
		});
		if (count === 0) {
			throw new HttpError('OUTBOX_EVENT_NOT_DEAD', 'Only a dead-lettered outbox event can be requeued.');
		}
		await auditService.record(tx, actor, {
			entityType: 'OutboxEvent',
			entityId: id,
			action: 'outbox_event.requeued',
			fromState: 'dead',
			toState: 'pending',
		});
		return tx.outboxEvent.findUniqueOrThrow({
			where: { id },
			select: { id: true, type: true, status: true, attempts: true, availableAt: true },
		});
	});
}

export interface OutboxBacklogStats {
	/** Dead events plus pending events older than the configured threshold. */
	count: number;
	deadCount: number;
	pendingBacklogCount: number;
	oldestAgeSeconds: number | null;
}

type OutboxBacklogRow = {
	deadCount: bigint;
	pendingBacklogCount: bigint;
	oldestCreatedAt: Date | null;
};

/**
 * Backlog counts for the admin overview (Phase 8, issue #505). One aggregate
 * query over the existing (status, availableAt, createdAt, id) index; it
 * counts only and never selects payloads or lastError text.
 */
export async function getOutboxBacklogStats(now: Date = new Date()): Promise<OutboxBacklogStats> {
	const staleBefore = new Date(now.getTime() - config.outbox.pendingBacklogMinutes * 60_000);
	const [row] = await prisma.$queryRaw<OutboxBacklogRow[]>`
		SELECT
			COUNT(*) FILTER (WHERE "status" = 'dead') AS "deadCount",
			COUNT(*) FILTER (WHERE "status" = 'pending' AND "createdAt" < ${staleBefore}) AS "pendingBacklogCount",
			MIN("createdAt") FILTER (
				WHERE "status" = 'dead' OR ("status" = 'pending' AND "createdAt" < ${staleBefore})
			) AS "oldestCreatedAt"
		FROM "OutboxEvent"
		WHERE "status" IN ('dead', 'pending')
	`;
	const deadCount = Number(row?.deadCount ?? 0n);
	const pendingBacklogCount = Number(row?.pendingBacklogCount ?? 0n);
	const oldest = row?.oldestCreatedAt ?? null;
	return {
		count: deadCount + pendingBacklogCount,
		deadCount,
		pendingBacklogCount,
		oldestAgeSeconds: oldest ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 1000)) : null,
	};
}