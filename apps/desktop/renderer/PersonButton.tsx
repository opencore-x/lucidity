import { useEffect, useState } from 'react';
import type { ParticipantIdentity, PublicProfile } from '@lucidity/shared';
import { api, errorText } from './api';
import { Modal } from './ui';

export function PersonAvatar({ person, large = false }: { person: ParticipantIdentity; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.avatarUrl]);
  const initials = person.name.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]).join('').toUpperCase() || '?';
  return <span className={`person-avatar${large ? ' large' : ''}`} aria-hidden="true">
    {person.avatarUrl && !failed ? <img src={person.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : initials}
  </span>;
}

export function PersonButton({ person, avatar = true, onProfile }: {
  person: ParticipantIdentity; onProfile?: (person: ParticipantIdentity) => void;
  /** Off when the message body already shows this person's photo. */
  avatar?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => api.subscribe(event => { if (event.type === 'connection' && event.connection.auth !== 'signed-in') setOpen(false); }), []);
  return <>
    <button className="person-button" onClick={() => onProfile ? onProfile(person) : setOpen(true)} title={`View ${person.name}’s profile`}>
      {avatar && <PersonAvatar person={person} />}<span>{person.name}</span>
    </button>
    {open && <PersonProfile person={person} onClose={() => setOpen(false)} />}
  </>;
}

export function PersonProfile({ person, onClose }: { person: ParticipantIdentity; onClose: () => void }) {
  const [profile, setProfile] = useState<PublicProfile>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    if (person.handle) {
      setError('');
      void api.request('personProfile', { id: person.id, handle: person.handle })
        .then(value => { if (active) setProfile(value); })
        .catch(cause => { if (active) setError(errorText(cause)); });
    }
    return () => { active = false; };
  }, [person.id, person.handle, attempt]);
  const shown = profile ?? person;
  return <Modal title="Profile" onClose={onClose} className="person-profile">
    <div className="person-profile-heading"><PersonAvatar person={shown} large /><div><h3>{shown.name}</h3>
      {shown.handle && <p>@{shown.handle}</p>}</div></div>
    {profile?.bio && <p className="person-bio">{profile.bio}</p>}
    {!profile && !error && person.handle && <p role="status">Loading profile…</p>}
    {!person.handle && <p>No public handle yet. This is the identity saved with the message.</p>}
    {error && <div role="alert"><p>{error}</p><button onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
  </Modal>;
}
