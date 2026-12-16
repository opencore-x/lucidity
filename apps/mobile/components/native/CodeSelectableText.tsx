import * as React from 'react';
import { requireNativeView } from 'expo';
import { Platform } from 'react-native';

export const codeTextSelectionPrototype = Platform.OS === 'ios' && !Platform.isPad &&
  process.env.EXPO_PUBLIC_CODE_TEXT_SELECTION === '1';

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

const NativeText = codeTextSelectionPrototype ? requireNativeView<Props & {
  allowsReply: boolean;
  onSelectionReply: (event: { nativeEvent: { text: string } }) => void;
}>('ComposerKeyboard', 'CodeSelectableTextView') : null;

export function CodeSelectableText(props: Props) {
  const selection = React.useContext(CodeSelectionContext);
  if (!NativeText) return null;
  return <NativeText {...props} allowsReply={!!selection?.onReply}
    onSelectionReply={({ nativeEvent }) => selection?.onReply?.(nativeEvent.text)} />;
}
