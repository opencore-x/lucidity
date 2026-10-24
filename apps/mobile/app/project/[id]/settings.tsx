import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Section, Text } from '@expo/ui/swift-ui';
import { ListScreen, underTitle } from '@/components/native/ListScreen';
import { ListRow } from '@/components/automations/nativeRows';
import { ProjectShareSection } from '@/components/ProjectSheet/ProjectShareSection';
import { LoadFailed } from '@/components/native/LoadFailed';
import { useProject } from '@/hooks/useProjects';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjectSheetStore } from '@/stores/projectSheetStore';

export default function ProjectSettingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data: project, isLoading, isError, error } = useProject(id);
  const { data: organizations = [] } = useOrganizations();
  const organization = organizations.find((org) => org.id === project?.organizationId);
  const openEditor = useProjectSheetStore((state) => state.openSheet);
  return (
    <ListScreen title="Project settings">
      <Stack.Screen options={{ headerBackButtonDisplayMode: 'minimal' }} />
      <Section modifiers={[underTitle()]}>
        {isError ? <LoadFailed what="this project" error={error} /> : !project ? (
          <Text>{isLoading ? 'Loading project…' : 'Project not found'}</Text>
        ) : (
          <>
            <ListRow title={project.name} subtitle={project.description ?? undefined} wrap chevron={false} />
            {project.userAccess !== 'view' ? (
              <ListRow symbol="pencil" title="Edit project" onPress={() => openEditor(project)} />
            ) : null}
            {organization ? (
              <ListRow symbol="building.2" title={organization.name} onPress={() => router.push(`/org/${organization.handle}`)} />
            ) : null}
          </>
        )}
      </Section>
      {project?.userAccess === 'owner' ? <ProjectShareSection project={project} /> : null}
    </ListScreen>
  );
}
