Phase 6: send an exactly-once expiry reminder before an unfulfilled lab order
expires ([issue #543](https://github.com/DocForum/docforum-core/issues/543)).
Added `LabOrder.expiryReminderSentAt` (delivery bookkeeping, no clinical
content mutation), configurable reminder windows (`LAB_ORDER_ROUTINE_REMINDER_DAYS`
and `LAB_ORDER_URGENT_REMINDER_DAYS`), and `runRemindExpiringLabOrders` in
`backend/src/jobs/lab-order-expiry.ts`.
