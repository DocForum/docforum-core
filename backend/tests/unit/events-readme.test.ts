// Issue #491: the event catalogue in src/events/README.md must list every
// event type in `eventPayloadSchemas`, so the table cannot drift from code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { eventPayloadSchemas } from '../../src/events';

const readme = readFileSync(join(__dirname, '../../src/events/README.md'), 'utf8');

/** Event types named in the first column of the catalogue table. */
function catalogueRows(markdown: string): string[] {
  const section = markdown.split(/^## Event catalogue$/m)[1] ?? '';
  return [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1]);
}

describe('src/events/README.md event catalogue (issue #491)', () => {
  const rows = catalogueRows(readme);
  const schemaTypes = Object.keys(eventPayloadSchemas);

  it('has a row for every event type in eventPayloadSchemas', () => {
    const missing = schemaTypes.filter((type) => !rows.includes(type));
    expect(missing, `add a catalogue row for: ${missing.join(', ')}`).toEqual([]);
  });

  it('has no row for an event type that no longer exists, and no duplicates', () => {
    const stale = rows.filter((type) => !schemaTypes.includes(type));
    expect(stale, `remove or rename catalogue rows for: ${stale.join(', ')}`).toEqual([]);
    expect(new Set(rows).size).toBe(rows.length);
  });
});
