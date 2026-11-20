import { useHandlePromptStore } from '../../stores/handlePromptStore';
import { useSheetStore } from '../../stores/sheetStore';
import { useProjectSheetStore } from '../../stores/projectSheetStore';
import { useRequestSheetStore } from '../../stores/requestSheetStore';
import { useTeamsStore } from '../../stores/teamsStore';
import { useNoteSearchSelection } from '../vault-search/selection';
import { useUsageSheetStore } from '../../stores/usageSheetStore';
import { useToastStore } from '../../stores/toastStore';

/** Sheets keep copies of API records outside React Query. */
export function resetAccountUi(): void {
  useHandlePromptStore.getState().activate(null);
  useUsageSheetStore.getState().close();
  useToastStore.getState().hideToast();
  useSheetStore.getState().resetState();
  useProjectSheetStore.setState({ project: null, isPresented: false });
  useRequestSheetStore.setState({
    organizationId: null,
    request: null,
    draft: null,
    isPresented: false,
  });
  useTeamsStore.setState({ organizationId: null });
  useNoteSearchSelection.setState({ path: '', match: undefined });
}
