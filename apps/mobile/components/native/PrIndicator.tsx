import * as React from 'react';
import { View, Text, Pressable, Modal, ScrollView, Linking } from 'react-native';
import { Button, Image, Text as UIText } from '@expo/ui/swift-ui';
import { foregroundStyle, font, buttonStyle } from '@/lib/ui/modifiers';
import { COLORS } from '@/lib/theme';
import {
  ACCENT,
  YELLOW,
  fabGlass,
  FAB_DIAMETER,
  FAB_ICON_SIZE,
  FAB_SCRIM,
} from '@/components/native/lucidChat';
import type { PrsResult } from '@/lib/roomClient';

/**
 * The Code tab's PR affordance (mirrors Claude Code's terminal chip). A native glass circle in the
 * fab column — the app's one always-visible, keyboard-aware zone, so it never collides with the
 * composer or tab bar — shows the open PR for the current session's branch. Tapping it opens the
 * repo-wide list. Split in two because the fab lives inside ChatSurface's SwiftUI Host while the
 * list is a React Native modal: {@link PrFab} goes in the `fab` prop, {@link PrListSheet} renders
 * as a sibling, and the Code tab shares the open state between them.
 */

/** Font size for the PR number inside the 56pt circle. Shrinks as the label grows so a 4- or
 *  5-digit PR still fits; keyed off the whole label length (`#154` = 4). */
function prLabelSize(len: number): number {
  if (len <= 3) return 16; // #7, #54
  if (len === 4) return 14; // #154
  if (len === 5) return 12; // #1547
  return 10; // #15479 and up
}

export function PrFab({
  result,
  scheme,
  onPress,
}: {
  result?: PrsResult;
  scheme: 'dark' | 'light';
  onPress: () => void;
}) {
  const prs = result?.prs ?? [];
  // The PR whose head is this session's branch (what Lucid commits onto) — the "this work" PR.
  const branchPr = result?.branch ? prs.find((p) => p.headRefName === result.branch) : undefined;
  if (!prs.length) return null;
  const glass = fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme]);

  // Repo has PRs but none on this branch → a pull-request glyph invites tapping to see them all,
  // rather than a bare number that would read as "this branch's PR" when it isn't.
  if (!branchPr) {
    return (
      <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
        <Image systemName="arrow.triangle.branch" size={FAB_ICON_SIZE} color={YELLOW} modifiers={glass} />
      </Button>
    );
  }

  const label = `#${branchPr.number}`;
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <UIText
        modifiers={[
          foregroundStyle(YELLOW),
          font({ size: prLabelSize(label.length), weight: 'semibold' }),
          ...glass,
        ]}>
        {label}
      </UIText>
    </Button>
  );
}

/** The repo-wide list, opened by tapping the fab. Each row deep-links to the PR on GitHub. */
export function PrListSheet({
  visible,
  onClose,
  result,
  dark,
}: {
  visible: boolean;
  onClose: () => void;
  result?: PrsResult;
  dark: boolean;
}) {
  const c = COLORS[dark ? 'dark' : 'light'];
  const prs = result?.prs ?? [];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'center',
          padding: 22,
        }}>
        <Pressable
          onPress={() => {}}
          style={{
            backgroundColor: c.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: c.border,
            maxHeight: '80%',
          }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 18,
              paddingTop: 16,
              paddingBottom: 10,
            }}>
            <Text style={{ color: c.foreground, fontSize: 17, fontWeight: '600' }}>
              Open pull requests
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: ACCENT, fontSize: 16, fontWeight: '600' }}>Done</Text>
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 14 }}>
            {result?.error ? (
              <Text
                style={{
                  color: c.mutedForeground,
                  fontSize: 13,
                  paddingHorizontal: 18,
                  paddingVertical: 10,
                }}>
                Couldn’t load PRs: {result.error}
              </Text>
            ) : prs.length === 0 ? (
              <Text
                style={{
                  color: c.mutedForeground,
                  fontSize: 14,
                  paddingHorizontal: 18,
                  paddingVertical: 10,
                }}>
                No open pull requests.
              </Text>
            ) : (
              prs.map((pr) => (
                <Pressable
                  key={pr.number}
                  onPress={() => void Linking.openURL(pr.url)}
                  style={{
                    paddingHorizontal: 18,
                    paddingVertical: 11,
                    borderTopWidth: 1,
                    borderTopColor: c.border,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: YELLOW, fontSize: 14, fontWeight: '600' }}>#{pr.number}</Text>
                    {pr.isDraft ? (
                      <Text style={{ color: c.mutedForeground, fontSize: 11 }}>draft</Text>
                    ) : null}
                    <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 14, flexShrink: 1 }}>
                      {pr.title}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={{ color: c.mutedForeground, fontSize: 11, marginTop: 2 }}>
                    {pr.headRefName}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
