import * as React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { SfIcon } from '@/lib/icons/sfToLucide';

export function CodeEmptyState({
  tip,
  scheme,
  topInset,
  bottomInset,
  gutter,
}: {
  tip: string;
  scheme: 'light' | 'dark';
  topInset: number;
  bottomInset: number;
  gutter: number;
}) {
  const [height, setHeight] = React.useState(0);
  const [tipHeight, setTipHeight] = React.useState(0);
  const dark = scheme === 'dark';
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          top: topInset + 16,
          bottom: bottomInset,
          left: gutter + 24,
          right: gutter + 24,
        },
      ]}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
    >
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Image
          source={
            dark
              ? require('@/assets/images/lucidity-mark-chalk.png')
              : require('@/assets/images/lucidity-mark-ink.png')
          }
          accessible={false}
          resizeMode="contain"
          style={{
            width: 96,
            height: 96,
            opacity: height / 2 - tipHeight > 64 ? 0.16 : 0,
          }}
        />
      </View>
      <View style={styles.tipRow}>
        <View
          onLayout={(event) => setTipHeight(event.nativeEvent.layout.height)}
          style={[
            styles.pill,
            {
              backgroundColor: dark ? '#FFFFFF0D' : '#00000006',
              borderColor: dark ? '#FFFFFF14' : '#0000000A',
            },
          ]}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <SfIcon name="sparkles" size={14} color={ANDROID_ACCENT[scheme]} />
          </View>
          <Text style={[styles.tip, { color: COLORS[scheme].mutedForeground }]}>
            {tip}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  tipRow: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  tip: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    textAlign: 'center',
    flexShrink: 1,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: 520,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 40,
    borderWidth: 1,
  },
});
