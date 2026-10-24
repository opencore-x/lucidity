import * as React from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { UserMenu } from '@/components/user-menu';
import { TeamsOverview } from '@/components/teams/teams-overview';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { useRequests } from '@/hooks/useRequests';
import { useStandups } from '@/hooks/useStandup';
import { useTeamsStore } from '@/stores/teamsStore';
import { canUseTeamTools, teamOrganization, teamProjects } from '@/lib/teams';
import { COLORS } from '@/lib/theme';
import { READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useCommandOrganization } from '@/hooks/useCommandScreen';

/** A stable Teams destination; the selected organization scopes only the content below it. */
export default function TeamsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const chrome = useChromeInsets();
  const organizationId = useTeamsStore((state) => state.organizationId);
  const organizations = useOrganizations();
  const projects = useProjects();
  const org = teamOrganization(organizations.data ?? [], organizationId);
  useCommandOrganization(org?.id);
  const teamToolsId = canUseTeamTools(org?.viewerRole) ? org?.id : undefined;
  const requests = useRequests(teamToolsId);
  const standups = useStandups(teamToolsId);
  const sharedProjects = React.useMemo(
    () => teamProjects(projects.data ?? [], org?.id),
    [projects.data, org?.id]
  );
  const [refreshing, setRefreshing] = React.useState(false);
  const headerRight = React.useCallback(() => <UserMenu />, []);
  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        organizations.refetch(),
        projects.refetch(),
        ...(teamToolsId ? [requests.refetch(), standups.refetch()] : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Teams', headerRight }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: COLORS[scheme].background }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          flexGrow: 1,
          width: '100%',
          maxWidth: READABLE_CONTENT_WIDTH,
          alignSelf: 'center',
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: chrome.bottom + chrome.safeAreaExtra + 24,
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />
        }>
        <TeamsOverview
          scheme={scheme}
          organization={org}
          organizationCount={organizations.data?.length ?? 0}
          loading={organizations.isPending}
          organizationError={organizations.isError}
          projects={sharedProjects}
          projectsLoading={projects.isPending}
          projectsError={projects.isError}
          openRequests={
            requests.isSuccess
              ? requests.data.filter((request) => request.task.status !== 'completed').length
              : undefined
          }
          standupCount={standups.isSuccess ? standups.data.length : undefined}
          onSwitchOrganization={() => router.push('/team-organizations')}
          onOrganizations={() => router.push('/organizations')}
          onRetryOrganizations={() => {
            void organizations.refetch();
          }}
          onRetryProjects={() => {
            void projects.refetch();
          }}
          onProject={(id) => router.push(`/(tabs)/(team)/project/${id}`)}
          onOrganization={() => {
            if (org) router.push(`/org/${org.handle}`);
          }}
          onSettings={() => {
            if (org) router.push(`/organizations/${org.id}`);
          }}
          onRequests={() => {
            if (org) router.push(`/procurement/${org.id}`);
          }}
          onStandups={() => {
            if (org) router.push(`/standups/${org.id}`);
          }}
        />
      </ScrollView>
    </>
  );
}
