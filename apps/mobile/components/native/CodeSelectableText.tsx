import * as React from 'react';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

// The keyboard module also exists in builds that predate the selectable view.
const supportsSelection = Platform.OS === 'ios' && !Platform.isPad &&
  requireOptionalNativeModule<{ supportsCodeTextSelection?: boolean }>('ComposerKeyboard')?.supportsCodeTextSelection === true;

export function shouldSelectCodeText(feature: 'ask' | 'code' | undefined, readOnly: boolean) {
  return supportsSelection && feature === 'code' && !readOnly;
}

export const CodeSelectionContext = React.createContext<{ onReply?: (text: string) => void } | null>(null);

type Props = {
  text: string;
  color: string;
  fontSize?: number;
  markdown?: boolean;
  monospaced?: boolean;
  bold?: boolean;
  alignment?: string;
};

const NativeText = supportsSelection ? requireNativeView<Props & {
  allowsReply: boolean;
  onSelectionReply: (event: { nativeEvent: { text: string } }) => void;
}>('ComposerKeyboard', 'CodeSelectableTextView') : null;

export function CodeSelectableText(props: Props) {
  const selection = React.useContext(CodeSelectionContext);
  if (!NativeText) return null;
  return <NativeText {...props} allowsReply={!!selection?.onReply}
    onSelectionReply={({ nativeEvent }) => selection?.onReply?.(nativeEvent.text)} />;
}
