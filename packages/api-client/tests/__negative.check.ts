import { DocForumClient } from '../src/client';

// Compile-only negative test: every call below must be a type error, so
// `tsc --noEmit` fails both if the contract drifts and if a call stops being
// rejected. Pairs with client.type-test.ts.
const client = new DocForumClient();

export async function negatives(): Promise<void> {
  // @ts-expect-error unknown path
  await client.request('get', '/nope');
  // @ts-expect-error signup has no GET
  await client.request('get', '/auth/signup');
  // @ts-expect-error missing required body fields
  await client.request('post', '/auth/signup', { body: { email: 'a@b.c' } });
  // @ts-expect-error wrong query value type
  await client.request('get', '/doctors', { query: { limit: 'many' } });
}
