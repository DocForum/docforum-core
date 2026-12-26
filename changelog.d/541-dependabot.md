Dependabot for npm packages and GitHub Actions
([issue #541](https://github.com/DocForum/docforum-core/issues/541)).
`.github/dependabot.yml` covers all four npm roots (`/backend`,
`/backend/tools/lint`, `/docs/site`, `/packages/api-client`) plus the
`github-actions` ecosystem, weekly, with a minor/patch group per root;
`typescript` is excluded from `backend/tools/lint`'s group because that
toolchain is pinned to the TS 6 compiler API. Maintainer handling of
Dependabot PRs (still needs a changelog entry/exemption, runs CI like any
same-repo PR, majors get their own PR) is documented directly in
`CONTRIBUTING.md`.
