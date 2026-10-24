import * as React from 'react';
import { create } from 'zustand';
import { createNavigationContainerRef, useNavigation, useRoute } from 'expo-router/react-navigation';
export { useFocusEffect } from 'expo-router/react-navigation';
export const navigationRef = createNavigationContainerRef<any>();
function Screen({ options }: { options: any }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => { navigation.setOptions(options); }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export const useLocalSearchParams = () => useRoute().params ?? {};
const router = {
  push: (target: any) => navigationRef.navigate(typeof target === 'object' && target.pathname.endsWith('/settings') ? 'settings' : 'destination', typeof target === 'object' ? target.params : { title: target }),
  back: () => navigationRef.goBack(), canGoBack: () => navigationRef.canGoBack(),
};
export const useRouter = () => router;
export const usePathname = () => '/project/preview';
export const Redirect = () => null;
const project = { id: 'preview', name: 'K5', key: 'K5', previousKeys: [], color: '#A8E000', description: 'Display and reporting work', organizationId: 'org', userAccess: 'owner', visibility: 'private' };
const titles = ['Decide: rebuild report-service on the portal stack, or keep it and integrate', 'Audit DGUS flash allocation and replace redundant baked text with font glyphs', 'Thermal: draw the ground live so the themes are worth showing'];
const tasks = Array.from({ length: 26 }, (_, i) => ({ id: `task-${i}`, projectId: 'preview', title: titles[i % 3], status: i > 22 ? 'completed' : i === 1 ? 'deferred' : i === 2 ? 'blocked' : 'pending', taskNumber: i + 1, priority: 500, parentTaskId: null, completedAt: i > 22 ? new Date() : null, dueDate: null, subtaskTotal: i === 2 ? 1 : 0, subtaskCompleted: 0 }));
export const useFixture = create<any>(() => ({ project, tasks, failed: false }));
const refetch = async () => {};
export const useProject = () => ({ data: useFixture(s => s.project), isLoading: false });
export const useProjects = () => ({ data: [useFixture(s => s.project)], refetch });
export const useTasks = () => ({ data: useFixture(s => s.tasks), isError: useFixture(s => s.failed), isLoading: false, refetch });
const mutate = { mutate: () => {}, mutateAsync: async () => {} };
export const useCreateTask = () => ({ mutateAsync: async (draft: any) => useFixture.setState((s: any) => ({ tasks: [...s.tasks, { ...tasks[0], ...draft, id: `new-${s.tasks.length}` }] })) });
export const useReorderTasks = () => mutate;
export const useUpdateTask = () => mutate;
export const useToggleTask = () => mutate;
export const useUpdateProject = () => mutate;
export const useDeleteProject = () => mutate;
export const useProjectTaskCounts = () => ({ data: new Map() });
export const useUndoableDeleteTask = () => ({ deleteTask: () => {} });
export const useOrganizations = () => ({ data: [{ id: 'org', name: 'Neucleosoft', handle: 'neucleosoft', avatarUrl: null }] });
export const useMyUserId = () => 'me';
export const useCommandScreen = () => {};
export const useQuickAddProjects = () => [];
export const useQuickAdd = () => null;
export const useCommentMentionSuggestions = () => [];
export const completeCommentMention = () => null;
export const useVoiceInput = () => ({ supported: false });
export const useEnvStore = (select: any) => select({ voiceMode: false });
export const useProjectMembers = () => ({ data: [] });
export const useInviteMember = () => mutate;
export const useUpdateMemberAccess = () => mutate;
export const useRemoveMember = () => mutate;
export const useSetProjectVisibility = () => mutate;
export const UserMenu = () => null;

export const useNavPrefsStore = (select: any) => select({ barSlots: ['dash', 'search', 'code', 'chat'], hasHydrated: true });
