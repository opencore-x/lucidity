import * as React from 'react';
import { View, Text, Pressable, Modal, ScrollView, Linking } from 'react-native';
import { COLORS } from '@/lib/theme';
import { ACCENT, YELLOW } from '@/components/native/lucidChat';
import type { PrsResult } from '@/lib/roomClient';

/**
 * The Code tab's PR list. Reached from the Pull requests row in the session-actions fab's GitHub
 * section; each row deep-links to the PR on GitHub.
 *
 * There used to be a `PrFab` beside it — a glass circle showing the branch's PR number, mirroring
 * Claude Code's terminal chip. It was superseded by the always-visible Octocat fab (a chip that
 * vanishes whenever a repo has no open PRs isn't somewhere you can reach for), and that fab has
 * since folded into the session-actions menu.
 */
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
                    <Text style={{ color: YELLOW, fontSize: 14, fontWeight: '600' }}>
                      #{pr.number}
                    </Text>
                    {pr.isDraft ? (
                      <Text style={{ color: c.mutedForeground, fontSize: 11 }}>draft</Text>
                    ) : null}
                    <Text
                      numberOfLines={1}
                      style={{ color: c.foreground, fontSize: 14, flexShrink: 1 }}>
                      {pr.title}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    style={{ color: c.mutedForeground, fontSize: 11, marginTop: 2 }}>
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
