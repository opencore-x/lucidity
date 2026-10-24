import { Host, Menu, Button, Image } from '@expo/ui/swift-ui';
import { accessibilityLabel, frame, disabled } from '@/lib/ui/modifiers';
import type { ArtifactMenuProps } from './artifact-menu.types';

export function ArtifactMenu(props: ArtifactMenuProps) {
  return <Host matchContents colorScheme={props.dark ? 'dark' : 'light'} ignoreSafeArea="all">
    <Menu modifiers={[accessibilityLabel(`Attachment actions: ${props.name}`)]} label={
      <Image systemName="ellipsis" size={19} color={props.dark ? '#BEBEC6' : '#626269'}
        modifiers={[frame({ width: 44, height: 44 })]} />
    }>
      <Button label={props.expanded ? 'Hide details' : 'Show details'} systemImage="info.circle" onPress={props.onToggleDetails} />
      {props.ready ? <>
        <Button label="Share" systemImage="square.and.arrow.up" onPress={props.onShare} modifiers={[disabled(props.busy)]} />
        <Button label="Show in Notes" systemImage="folder" onPress={props.onShowInNotes} modifiers={[disabled(props.busy)]} />
      </> : null}
    </Menu>
  </Host>;
}
