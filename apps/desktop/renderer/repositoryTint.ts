const repositoryTints = [
  '#ffffff', '#b5b5b5', '#696969', '#000000',
  '#eca2a2', '#eab488', '#e7d393', '#c8d78c', '#a6d494', '#92deb8',
  '#8eded4', '#91cfe9', '#99b5ed', '#a7a4ed', '#c4a5e8', '#dfa6dc', '#e7a7c4',
] as const;

export function repositoryTint(repositoryId: string): string {
  // Hash the full identity so opening, moving, or closing a neighbor cannot change the color.
  let hash = 2166136261;
  for (let index = 0; index < repositoryId.length; index++) {
    hash = Math.imul(hash ^ repositoryId.charCodeAt(index), 16777619);
  }
  return repositoryTints[(hash >>> 0) % repositoryTints.length]!;
}
