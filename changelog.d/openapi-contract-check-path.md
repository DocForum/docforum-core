CI: the "Check OpenAPI contract is committed" step now compares the right
file. The job runs in `backend/`, so its old path `backend/openapi.json`
matched nothing and the step always passed, even when the committed contract
was stale. A PR that adds or changes a route must commit the output of
`npm run openapi:generate`.
