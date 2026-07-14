import * as React from 'react';
import { View, Text, Pressable, Modal, ScrollView, Linking } from 'react-native';
import { COLORS } from '@/lib/theme';
import { ACCENT, YELLOW } from '@/components/native/lucidChat';
import type { PrsResult } from '@/lib/roomClient';

/**
 * The Code tab's PR affordance (mirrors Claude Code's terminal chip): a small yellow pill that
 * shows the open PR for the current session's branch, floated over the transcript near the
 * composer. Tapping it reveals every open PR in the repo. Renders nothing until the daemon has
 * answered with at least one PR — so a repo with none, or an unreachable `gh`, shows no chrome.
 */
export function CodePrIndicator({
  result,
  dark,
  bottom,
}: {
  result?: PrsResult;
  dark: boolean;
  /** Distance from the screen bottom — tuned by the caller to clear the tab bar/composer. */
  bottom: number;
}) {
  const [open, setOpen] = React.useState(false);
  const c = COLORS[dark ? 'dark' : 'light'];
  const prs = result?.prs ?? [];
  // The PR for this session's branch (what Lucid commits onto) — the "this work" chip.
  const branchPr = result?.branch ? prs.find((p) => p.headRefName === result.branch) : undefined;
  if (!prs.length) return null;

  const label = branchPr ? `#${branchPr.number}` : `${prs.length} PR${prs.length > 1 ? 's' : ''}`;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={8}
        style={{
          position: 'absolute',
          left: 16,
          bottom,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 5,
          paddingHorizontal: 11,
          paddingVertical: 6,
          borderRadius: 14,
          backgroundColor: dark ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.8)',
          borderWidth: 1,
          borderColor: c.border,
        }}>
        <Text style={{ color: YELLOW, fontSize: 13, fontWeight: '600' }}>{label}</Text>
        {branchPr?.isDraft ? (
          <Text style={{ color: c.mutedForeground, fontSize: 11 }}>draft</Text>
        ) : null}
      </Pressable>
      <PrListSheet visible={open} onClose={() => setOpen(false)} result={result} dark={dark} />
    </>
  );
}

/** The repo-wide list, opened by tapping the chip. Each row deep-links to the PR on GitHub. */
function PrListSheet({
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
