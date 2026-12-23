Referring doctor can filter their created-referrals list by status
([issue #536](https://github.com/DocForum/docforum-core/issues/536)).
`GET /referrals/created` accepts an optional `status` query parameter —
one value or a comma-separated list, reusing the existing referral status
enum — applied as a Prisma `in` filter in `listReferralsCreatedBy`. Omitted,
behaviour is unchanged; an invalid status returns `400`. No schema change.
