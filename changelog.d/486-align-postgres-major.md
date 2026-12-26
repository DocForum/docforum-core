Phase 9: align the Postgres major version used locally, in load tests and in
CI ([issue #486](https://github.com/DocForum/docforum-core/issues/486)).
`infra/docker/docker-compose.yml` and `.github/workflows/load-tests.yml` now
both run `postgres:18`, matching the embedded-Postgres integration-test
suite and the backup restore drill. `infra/docker/README.md` documents that
an existing local volume created under Postgres 16 cannot be opened by 18,
and gives the reset command. `ARCHITECTURE.md` §2's database row now records
the chosen major version in one place. The staging/production managed
Postgres version is out of scope here — `infra/render.staging.yaml` has no
version pin to change.
