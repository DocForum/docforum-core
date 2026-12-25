Phase 9: CI check that PRs add a valid changelog.d fragment (closes #363).
`scripts/check-changelog-fragment.mjs` fails a PR that adds no new
`changelog.d/<issue-number>-<short-slug>.md` file or whose fragment has a bad
filename, a leading `- `, or a date line. The `no-changelog` label opts out.
Rules are shared with `scripts/fold-changelog.mjs` through
`scripts/changelog-fragment.mjs`. No schema or endpoint changes.
