import { DocForumClient } from '../src/client';

// Compile-only test: `tsc --noEmit` fails if these calls stop matching the
// generated contract. It exercises three real endpoints with their shapes.
export async function typeTest(client: DocForumClient = new DocForumClient()): Promise<void> {
  const health: { status?: 'ok' } = await client.request('get', '/health');
  void health;

  await client.request('post', '/auth/signup', {
    body: { role: 'patient', email: 'patient@example.com', password: 'correct-horse', fullName: 'Pat Ient' },
  });

  await client.request('get', '/doctors', { query: { specialty: 'cardiology', limit: 10 } });
}
