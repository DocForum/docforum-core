-- Issue #526: case-insensitive substring search on facility name
-- (`GET /facilities/eligible?q=`). pg_trgm is already enabled by the
-- 20261021090000_doctor_discovery_trigram_search migration.
CREATE INDEX "FacilityProfile_name_trgm_idx"
  ON "FacilityProfile" USING GIN ("name" gin_trgm_ops);
