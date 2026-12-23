import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MentionPerson } from '../src/personMentions';
import { api } from './api';
import { PersonProfile } from './PersonButton';
import './personMentions.css';

/** A person's first mention in a message: their photo, when one loads, and the name as written.
 * Without a photo the name stays a quiet control rather than gaining initials. */
export function PersonMention({ person, children }: { person: MentionPerson; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.avatarUrl]);
  useEffect(() => api.subscribe(event => { if (event.type === 'connection' && event.connection.auth !== 'signed-in') setOpen(false); }), []);
  const photo = person.avatarUrl && !failed;
  return <>
    <button type="button" className={`person-mention${photo ? ' has-photo' : ''}`} aria-label={`View ${person.name}’s profile`}
      title={`View ${person.name}’s profile`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {photo && <img src={person.avatarUrl!} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />}
      {children}
    </button>
    {/* A dialog is not phrasing content, so it cannot sit inside the paragraph. */}
    {open && createPortal(<PersonProfile person={person} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
