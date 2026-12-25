Phase 6: patients are notified when a prescription or lab order is issued
([issue #444](https://github.com/DocForum/docforum-core/issues/444)).
Order issuance (including corrections) publishes `order.issued` inside its
transaction, and the handler sends `order_ready` with `sourceEventId`. The
payload carries ids only. A dependent profile with no login has no user id, so
no notification is sent for that profile. Failed issuance publishes nothing.
