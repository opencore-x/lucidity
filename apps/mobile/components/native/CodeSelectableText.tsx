import * as React from 'react';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, useWindowDimensions } from 'react-native';
import { Overlay, Text, VStack } from '@expo/ui/swift-ui';
import { font as systemFont } from '@expo/ui/swift-ui/modifiers';
import { CODE_SELECTION_FONT_NAMES } from '@/lib/fonts';
import { accessibilityHidden, fixedSize, frame, hidden, onGeometryChange } from '@/lib/ui/modifiers';

// The keyboard module also exists in builds that predate the selectable view.
const keyboard = Platform.OS === 'ios' && !Platform.isPad ? requireOptionalNativeModule<{
  supportsCodeTextSelection?: boolean;
  supportsCodeTextSelectionTypography?: boolean;
}>('ComposerKeyboard') : null;
const supportsSelection = keyboard?.supportsCodeTextSelection === true;
const supportsTypography = keyboard?.supportsCodeTextSelectionTypography === true;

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
  fontNames?: typeof CODE_SELECTION_FONT_NAMES;
  fitUserMessageWidth?: boolean;
  allowsReply: boolean;
  onSelectionReply: (event: { nativeEvent: { text: string } }) => void;
}>('ComposerKeyboard', 'CodeSelectableTextView') : null;

/** Supply a width cap for plain user bubbles while UIKit still measures the wrapped height. */
function FitUserMessageWidth({ text, fontSize, children }: { text: string; fontSize: number; children: React.ReactNode }) {
  const { fontScale } = useWindowDimensions();
  const [measurement, setMeasurement] = React.useState<{ text: string; fontSize: number; fontScale: number; width: number }>();
  const width = measurement?.text === text && measurement.fontSize === fontSize && measurement.fontScale === fontScale
    ? measurement.width : undefined;
  return <Overlay alignment="topLeading">
    <VStack alignment="leading" modifiers={[frame({ maxWidth: width, alignment: 'leading' })]}>
      {children}
    </VStack>
    {width === undefined ? <Overlay.Content>
      {/* The installed UIKit view fills its proposal. Measure the ideal width with native text
          off the layout path. Use the scalable system body style at non-default text sizes to
          leave room for UIKit's scaled body font. The overlay never sets the bubble's height. */}
      <Text modifiers={[
        systemFont(fontScale === 1 ? { size: fontSize } : { textStyle: 'body' }),
        fixedSize({ horizontal: true, vertical: true }),
        hidden(), accessibilityHidden(true),
        onGeometryChange(({ width }) => {
          if (Number.isFinite(width)) setMeasurement({ text, fontSize, fontScale, width: Math.max(1, Math.ceil(width)) });
        }),
      ]}>{text}</Text>
    </Overlay.Content> : null}
  </Overlay>;
}

export function CodeSelectableText({ fitUserMessageWidth = false, ...props }: Props & { fitUserMessageWidth?: boolean }) {
  const selection = React.useContext(CodeSelectionContext);
  if (!NativeText) return null;
  const typography = supportsTypography ? { fontNames: CODE_SELECTION_FONT_NAMES, fitUserMessageWidth } : {};
  const text = <NativeText {...props} {...typography} allowsReply={!!selection?.onReply}
    onSelectionReply={({ nativeEvent }) => selection?.onReply?.(nativeEvent.text)} />;
  return fitUserMessageWidth && !supportsTypography ? <FitUserMessageWidth text={props.text} fontSize={props.fontSize ?? 16}>
    {text}
  </FitUserMessageWidth> : text;
}
