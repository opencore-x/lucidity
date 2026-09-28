import * as FileSystem from 'expo-file-system/legacy';
import {
  GitHubContributionsResponseSchema,
  type GitHubContributionsResponse,
} from '@lucidity/shared';

// One file per Clerk identity AND GitHub account; switching users cannot reuse another graph.
function pathFor(key: string) {
  return FileSystem.documentDirectory + `github-contributions-${encodeURIComponent(key)}.json`;
}

export async function loadGitHubContributions(
  key: string
): Promise<GitHubContributionsResponse | undefined> {
  for (const path of [pathFor(key), pathFor(key) + '.tmp']) {
    try {
      const parsed = GitHubContributionsResponseSchema.safeParse(
        JSON.parse(await FileSystem.readAsStringAsync(path))
      );
      if (parsed.success) return parsed.data;
    } catch {
      /* Missing or interrupted cache write; try the recovery file. */
    }
  }
  return undefined;
}

let saving = Promise.resolve();
export const flushContributionWrites = () => saving;
export function saveGitHubContributions(key: string, data: GitHubContributionsResponse) {
  const snapshot = JSON.stringify(data);
  saving = saving.then(async () => {
    try {
      const path = pathFor(key);
      await FileSystem.writeAsStringAsync(path + '.tmp', snapshot);
      await FileSystem.moveAsync({ from: path + '.tmp', to: path });
    } catch {
      /* Persistence is best effort; retain the live graph. */
    }
  });
  return saving;
}
