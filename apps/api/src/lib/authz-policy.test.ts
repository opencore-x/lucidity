import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEMBER_ACCESS_VALUES,
  ORG_ROLE_VALUES,
  PROJECT_VISIBILITY_VALUES,
} from '@lucidity/shared';
import {
  decideProjectAccess,
  decideProjectOwnerAccess,
  holdsAsCreator,
  type ProjectVisibility,
} from './authz-policy.js';

// A personal project — no organization involved. `orgRole: null` is what every
// project looked like before orgs existed, so these cases also pin the promise
// that adding orgs changed nothing for the single-player app.
const personal = { orgRole: null };

// Owner can always read and write, regardless of visibility.
test('owner: read + write allowed (private)', () => {
  const ctx = { isOwner: true, memberAccess: null, visibility: 'private' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), true);
  assert.equal(decideProjectAccess('write', ctx), true);
});

test('owner: read + write allowed (public)', () => {
  const ctx = { isOwner: true, memberAccess: null, visibility: 'public' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), true);
  assert.equal(decideProjectAccess('write', ctx), true);
});

// Member with edit: read + write.
test('member edit: read + write allowed', () => {
  const ctx = { isOwner: false, memberAccess: 'edit' as const, visibility: 'shared' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), true);
  assert.equal(decideProjectAccess('write', ctx), true);
});

// Member with view: read only, no write.
test('member view: read allowed, write denied', () => {
  const ctx = { isOwner: false, memberAccess: 'view' as const, visibility: 'shared' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), true);
  assert.equal(decideProjectAccess('write', ctx), false);
});

// Non-member on a private project: nothing.
test('outsider on private: read + write denied', () => {
  const ctx = { isOwner: false, memberAccess: null, visibility: 'private' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), false);
  assert.equal(decideProjectAccess('write', ctx), false);
});

// Non-member on a public project: read only.
test('outsider on public: read allowed, write denied', () => {
  const ctx = { isOwner: false, memberAccess: null, visibility: 'public' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), true);
  assert.equal(decideProjectAccess('write', ctx), false);
});

// A 'shared' visibility alone (no membership) grants nothing to an outsider —
// sharing is membership-driven, not visibility-driven.
test('outsider on shared (no membership): read + write denied', () => {
  const ctx = { isOwner: false, memberAccess: null, visibility: 'shared' as const, ...personal };
  assert.equal(decideProjectAccess('read', ctx), false);
  assert.equal(decideProjectAccess('write', ctx), false);
});

// Public visibility never elevates a view-member to write.
test('member view on public: write still denied', () => {
  const ctx = { isOwner: false, memberAccess: 'view' as const, visibility: 'public' as const, ...personal };
  assert.equal(decideProjectAccess('write', ctx), false);
});

// `shared` is stored but inert, and the app no longer offers it. If it ever gets a
// meaning, this fails and the picker has to change with it.
test('shared grants exactly what private does, in every context', () => {
  for (const mode of ['read', 'write'] as const)
    for (const isOwner of [true, false])
      for (const memberAccess of [null, ...MEMBER_ACCESS_VALUES])
        for (const orgRole of [null, ...ORG_ROLE_VALUES]) {
          const ctx = { isOwner, memberAccess, orgRole };
          assert.equal(
            decideProjectAccess(mode, { ...ctx, visibility: 'shared' }),
            decideProjectAccess(mode, { ...ctx, visibility: 'private' }),
            JSON.stringify({ mode, ...ctx }),
          );
        }
});

test('every visibility value states what a stranger gets', () => {
  // Typed by the enum, so a new value can't be added without deciding this.
  const strangerCanRead: Record<ProjectVisibility, boolean> = {
    private: false,
    shared: false,
    public: true,
  };
  for (const visibility of PROJECT_VISIBILITY_VALUES) {
    const ctx = { isOwner: false, memberAccess: null, visibility, ...personal };
    assert.equal(decideProjectAccess('read', ctx), strangerCanRead[visibility], visibility);
    assert.equal(decideProjectAccess('write', ctx), false, visibility);
  }
});

// --- organizations -------------------------------------------------------

// The small-company default: being in the org is enough to work on its projects.
for (const role of ['owner', 'admin', 'member'] as const) {
  test(`org ${role}: read + write on a private org project`, () => {
    const ctx = {
      isOwner: false,
      memberAccess: null,
      visibility: 'private' as const,
      orgRole: role,
    };
    assert.equal(decideProjectAccess('read', ctx), true);
    assert.equal(decideProjectAccess('write', ctx), true);
  });
}

// A guest is a contractor. Belonging to the org grants them nothing — they reach
// a project only through an explicit project membership, which is what keeps
// them from discovering the rest of the org's work.
test('org guest: no access without an explicit project membership', () => {
  const ctx = {
    isOwner: false,
    memberAccess: null,
    visibility: 'private' as const,
    orgRole: 'guest' as const,
  };
  assert.equal(decideProjectAccess('read', ctx), false);
  assert.equal(decideProjectAccess('write', ctx), false);
});

test('org guest WITH a project membership: normal member rules apply', () => {
  const view = {
    isOwner: false,
    memberAccess: 'view' as const,
    visibility: 'private' as const,
    orgRole: 'guest' as const,
  };
  assert.equal(decideProjectAccess('read', view), true);
  assert.equal(decideProjectAccess('write', view), false);

  const edit = { ...view, memberAccess: 'edit' as const };
  assert.equal(decideProjectAccess('write', edit), true);
});

// Someone outside the org gets nothing from the project being inside one.
test('outsider on a private org project: denied', () => {
  const ctx = {
    isOwner: false,
    memberAccess: null,
    visibility: 'private' as const,
    orgRole: null,
  };
  assert.equal(decideProjectAccess('read', ctx), false);
  assert.equal(decideProjectAccess('write', ctx), false);
});

// --- owner-only operations ----------------------------------------------

test('owner-only ops: the project owner qualifies', () => {
  assert.equal(decideProjectOwnerAccess({ isOwner: true, orgRole: null }), true);
});

test('owner-only ops: org admins and owners qualify', () => {
  assert.equal(decideProjectOwnerAccess({ isOwner: false, orgRole: 'admin' }), true);
  assert.equal(decideProjectOwnerAccess({ isOwner: false, orgRole: 'owner' }), true);
});

// A member can do the work but cannot destroy the container, and a guest is
// nowhere near it.
test('owner-only ops: plain org members and guests do not qualify', () => {
  assert.equal(decideProjectOwnerAccess({ isOwner: false, orgRole: 'member' }), false);
  assert.equal(decideProjectOwnerAccess({ isOwner: false, orgRole: 'guest' }), false);
  assert.equal(decideProjectOwnerAccess({ isOwner: false, orgRole: null }), false);
});

test('removed from the organization: no grant counts, only what the public can read', () => {
  for (const isOwner of [true, false])
    for (const memberAccess of [null, ...MEMBER_ACCESS_VALUES])
      for (const visibility of PROJECT_VISIBILITY_VALUES) {
        const ctx = { isOwner, memberAccess, visibility, orgRole: null, removed: true };
        assert.equal(decideProjectAccess('read', ctx), visibility === 'public');
        assert.equal(decideProjectAccess('write', ctx), false);
      }
});

test('creator rights: always on a personal project, only while a member inside an org', () => {
  const personalProject = { userId: 'me', organizationId: null };
  const orgProject = { userId: 'me', organizationId: 'org' };
  assert.equal(holdsAsCreator('me', personalProject, null), true);
  assert.equal(holdsAsCreator('someone', personalProject, null), false);
  for (const role of ORG_ROLE_VALUES) assert.equal(holdsAsCreator('me', orgProject, role), true);
  assert.equal(holdsAsCreator('me', orgProject, null), false);
  assert.equal(holdsAsCreator('someone', orgProject, 'member'), false);
});
