import { router } from 'expo-router';
import type { ContentReportTarget } from '@lucidity/shared';
import { useSheetStore } from '@/stores/sheetStore';

export function openContentReport(contentType: ContentReportTarget['contentType'], contentId: string) {
  useSheetStore.getState().closeSheet();
  router.push({ pathname: '/messaging-safety', params: { contentType, contentId } });
}
