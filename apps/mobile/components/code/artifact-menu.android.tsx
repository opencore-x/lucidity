import { View } from 'react-native';
import { MenuView } from '@expo/ui/community/menu';
import { Ellipsis } from 'lucide-react-native';
import type { ArtifactMenuProps } from './artifact-menu.types';

export function ArtifactMenu(props: ArtifactMenuProps) {
  return <MenuView actions={[
    { id: 'details', title: props.expanded ? 'Hide details' : 'Show details' },
    ...(props.ready ? [
      { id: 'share', title: 'Share', attributes: { disabled: props.busy } },
      { id: 'notes', title: 'Show in Notes', attributes: { disabled: props.busy } },
    ] : []),
  ]} onPressAction={({ nativeEvent }) => {
    if (nativeEvent.event === 'details') props.onToggleDetails();
    if (nativeEvent.event === 'share') props.onShare();
    if (nativeEvent.event === 'notes') props.onShowInNotes();
  }}>
    <View accessible accessibilityRole="button" accessibilityLabel={`Attachment actions: ${props.name}`}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Ellipsis size={20} color={props.dark ? '#BEBEC6' : '#626269'} />
    </View>
  </MenuView>;
}
