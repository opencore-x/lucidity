import { useState } from 'react';
import { FolderOpen } from 'lucide-react';

function avatarSource(repoUrl?: string) {
  if (!repoUrl) return;
  try {
    const url = new URL(repoUrl);
    const owner = url.pathname.match(/^\/([a-z\d-]{1,39})\/[^/]+\/?$/i)?.[1];
    if (url.origin === 'https://github.com' && !url.username && !url.password && owner)
      return `https://github.com/${owner}.png?size=40`;
  } catch { /* Local repositories have no GitHub owner. */ }
}

export function RepositoryAvatar({ repoUrl }: { repoUrl?: string }) {
  const src = avatarSource(repoUrl);
  const [failed, setFailed] = useState<string>();
  return <span className="repository-avatar" aria-hidden="true">
    {src && failed !== src
      ? <img src={src} alt="" width={18} height={18} draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      : <FolderOpen size={16} />}
  </span>;
}
