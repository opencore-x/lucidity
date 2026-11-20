import test from 'node:test';
import assert from 'node:assert/strict';
import { PeopleService } from './peopleService.js';

const person = { id: '01900000-0000-7000-8000-0000000000a1', name: 'Alice', handle: 'alice', avatarUrl: null, bio: 'Designer' };
test('profile lookup returns only public fields and refuses a reassigned handle', async () => {
  let profile = { ...person, email: 'private@example.test' };
  const service = new PeopleService({ apiUrl: 'https://api.example.test', session: () => ({ accountId: 'owner', credential: 'secret' }),
    fetch: async (url, options) => {
      assert.equal(String(url), 'https://api.example.test/api/users/by-handle/alice');
      assert.equal(options?.redirect, 'error');
      return Response.json(profile);
    } });
  assert.deepEqual(await service.profile({ id: person.id, handle: 'alice' }), person);
  profile = { ...profile, id: '01900000-0000-7000-8000-0000000000a2' };
  await assert.rejects(service.profile({ id: person.id, handle: 'alice' }), /someone else/);
  await assert.rejects(service.profile({ id: person.id, handle: '../../private' }));
});

test('signing out during a lookup discards the response', async () => {
  let session: { accountId: string; credential: string } | undefined = { accountId: 'owner', credential: 'secret' };
  const service = new PeopleService({ apiUrl: 'https://api.example.test', session: () => session, fetch: async () => {
    session = undefined; return Response.json(person);
  } });
  await assert.rejects(service.profile({ id: person.id, handle: 'alice' }), /account changed/);
  await assert.rejects(service.profile({ id: person.id, handle: 'alice' }), /Sign in/);
});
