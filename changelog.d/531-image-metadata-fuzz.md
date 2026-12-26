Tests: property-based fuzzing for attachment sniffing and image metadata
stripping ([issue #531](https://github.com/DocForum/docforum-core/issues/531)).
Added `backend/tests/unit/image-metadata.fuzz.test.ts` (seeded `fast-check`
properties for random bytes, truncated images and corrupted segment lengths)
and fixed two malformed-input bugs it found: a truncated JPEG header lost its
last byte, and a truncated PNG chunk tail was duplicated.
