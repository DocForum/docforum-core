Phase 9: `GET /consultations/mine` and `GET /consultations/doctor` no longer
load every appointment the caller has ever had just to build an id→context
map ([issue #476](https://github.com/DocForum/docforum-core/issues/476)).
Consultations are now paged through the `appointment` relation by the
caller's patient/doctor profile id
(`consultationsRepo.findConsultationsPageForProfile`), and only the returned
page's appointment context is fetched afterward, in one query
(`appointmentsService.getAppointmentContextsByIds`). Response shape and
cursor format (`createdAt, id`) are unchanged; existing query-count budgets
for both endpoints are unchanged. No schema or endpoint changes.
