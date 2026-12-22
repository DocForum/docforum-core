---
file: CONTRIBUTING.md
section: 3. Before you open a PR
---
- Dependabot (issue #541, `.github/dependabot.yml`) opens weekly grouped PRs
  for each npm root and for GitHub Actions. Treat a Dependabot PR like any
  other: it still needs a `changelog.d/` entry (or, if the bump is truly
  changelog-noise, a one-line note in its PR description saying so counts as
  the "documented exemption") before a maintainer merges it. A Dependabot PR
  is a same-repo branch, not a fork PR, so `ci.yml` and `pr-malware-scan.yml`
  both run on it automatically with no approval step; `pr-ci-auto-approve.yml`
  only does anything on an actual fork PR, so there is nothing to approve by
  hand either way. A major bump is never grouped with minors/patches, so it
  always gets its own PR and its own review. `typescript` majors are ignored
  in `backend/tools/lint/` on purpose (see `backend/tools/lint/eslint.config.mjs`);
  don't manually merge around that ignore without updating the
  TS-6-compatibility shim first.
