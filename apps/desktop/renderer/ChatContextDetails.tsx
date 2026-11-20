import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronRight, Folder } from 'lucide-react';
import type { ParticipantIdentity, Project, SharedProject, UserOrganization } from '@lucidity/shared';
import { api, errorText } from './api';
import { PersonAvatar } from './PersonButton';

export type ProfileContext = { kind: 'project'; value: SharedProject } | { kind: 'organization'; value: UserOrganization };
export const projectAccess = (access?: string) => access === 'owner' ? 'You own this project' : access === 'edit' ? 'You can edit' : 'You can view';

export function ChatContextDetails({ context, person, sharedProjects, onProject, onOpenProject }: {
  context: ProfileContext; person: ParticipantIdentity; sharedProjects: SharedProject[];
  onProject: (project: SharedProject) => void; onOpenProject: (id: string) => void;
}) {
  const [projects, setProjects] = useState<Project[]>(), [organization, setOrganization] = useState<UserOrganization>();
  const [error, setError] = useState(''), [revision, retry] = useState(0);
  useEffect(() => {
    let stale = false; setProjects(undefined); setError('');
    void Promise.all([api.request('taskProjects', undefined), context.kind === 'organization' && person.handle
      ? api.request('chatOrganizations', { handle: person.handle }) : Promise.resolve([])])
      .then(([items, orgs]) => {
        if (stale) return;
        if (context.kind === 'project' && !items.some(item => item.id === context.value.id)) throw Error('This project is no longer available to your account.');
        const org = orgs.find(item => item.id === context.value.id);
        if (context.kind === 'organization' && !org) throw Error('This organization is no longer shared with you.');
        setOrganization(org); setProjects(items);
      }).catch(cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [context.kind, context.value.id, person.handle, revision]);
  if (error) return <div className="chat-error" role="alert">{error}<button onClick={() => retry(value => value + 1)}>Retry details</button></div>;
  if (!projects) return <p className="chat-muted" role="status">Loading {context.kind}…</p>;
  if (context.kind === 'project') {
    const project = projects.find(item => item.id === context.value.id)!;
    return <>
      <div className="chat-context-title"><span className="chat-project-mark" style={{ color: project.color ?? 'var(--muted)' }}><Folder size={23} /></span><div><h2>{project.name}</h2>{project.key && <p>{project.key}</p>}</div></div>
      <p className="chat-muted">{projectAccess(project.userAccess)}</p>
      {project.description && <p className="chat-context-description">{project.description}</p>}
      {project.isArchived ? <p className="chat-muted">This project is archived.</p> : <button className="chat-open-project" onClick={() => onOpenProject(project.id)}>Open project<ArrowUpRight size={15} /></button>}
    </>;
  }
  const shared = projects.filter(project => !project.isArchived && project.organizationId === organization!.id && sharedProjects.some(item => item.id === project.id));
  return <>
    <div className="chat-context-title"><PersonAvatar person={organization!} large /><div><h2>{organization!.name}</h2><p>@{organization!.handle}</p></div></div>
    <section><h3>Membership</h3><p className="chat-muted">{person.name} is {organization!.role === 'owner' ? 'an owner' : organization!.role === 'admin' ? 'an admin' : `a ${organization!.role}`}.</p><p className="chat-muted">You belong to this organization too.</p></section>
    <section><h3>Projects shared with {person.name}</h3>{shared.length ? shared.map(project => <button className="chat-context-row" key={project.id} onClick={() => onProject({ id: project.id, name: project.name, color: project.color, access: project.userAccess ?? 'view' })}>
      <span className="project-color" style={{ background: project.color ?? 'var(--muted)' }} /><span className="chat-context-row-copy"><strong>{project.name}</strong><small>{projectAccess(project.userAccess)}</small></span><ChevronRight size={14} />
    </button>) : <p className="chat-muted">No active projects shared here.</p>}</section>
  </>;
}
