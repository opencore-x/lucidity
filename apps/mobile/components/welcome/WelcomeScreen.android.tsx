import * as React from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Bell, CircleCheck } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { RNMonogram } from '@/components/native/RNMonogram';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useDiscoverableOrganizations } from '@/hooks/useOrganizations';
import { useJoinDiscoverable } from '@/components/native/DiscoverOrg';
import { requestNotificationPermissions } from '@/lib/notifications';

/**
 * The Android half of onboarding. Same three questions and the same stores as the iOS
 * screen, drawn in plain React Native because every container the iOS side uses (List,
 * Section, Toggle, the inset-grouped style) is SwiftUI and renders nothing here.
 *
 * Deliberately NOT a transplant of the iOS look. An inset-grouped list reads as an iPhone
 * app on Android; the shape below is a Material grouped surface, one rounded card per
 * question with the section title outside it. Ripple on every pressable, because a press
 * with no ripple is the thing Android users notice first.
 *
 * The palette is inline rather than imported. It is deliberate for now: this is the only
 * Android screen that exists, and hardcoding it here beats inventing a token file that
 * the Android UI kit is about to define properly. Move these to the kit's tokens when it
 * lands and delete the block.
 */
const C = {
  bg: '#000000',
  surface: '#141416',
  surfaceHigh: '#1C1C1F',
  outline: '#2A2A2E',
  text: '#FFFFFF',
  muted: '#9A9AA0',
  accent: ANDROID_ACCENT.dark,
  onAccent: '#00131F',
};

const CODE_KEY = 'code';

export function WelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();

  const barSlots = useNavPrefsStore((s) => s.barSlots);
  const toggleSlot = useNavPrefsStore((s) => s.toggleSlot);
  const completeOnboarding = useNavPrefsStore((s) => s.completeOnboarding);

  const { data: discoverable = [] } = useDiscoverableOrganizations();
  const { join, pending: joinPending } = useJoinDiscoverable();

  const [notificationsAsked, setNotificationsAsked] = React.useState(false);
  const codeOn = barSlots.includes(CODE_KEY);

  const handleNotifications = React.useCallback(async () => {
    setNotificationsAsked(true);
    const granted = await requestNotificationPermissions();
    if (!granted) {
      Alert.alert(
        'No notifications',
        'You can still see everything under Activity. Turn them on later in Android Settings if you change your mind.'
      );
    }
  }, []);

  const handleDone = React.useCallback(() => {
    completeOnboarding();
    router.replace('/');
  }, [completeOnboarding, router]);

  // Icons are sized against the user's font scale so they stay level with the label they
  // sit beside. Android's display-size setting goes further than iOS Dynamic Type does.
  const iconSize = Math.round(20 * Math.min(fontScale, 1.5));

  return (
    <>
      <Stack.Screen options={{ title: 'Welcome', headerBackVisible: false }} />
      <ScrollView
        style={styles.root}
        contentContainerStyle={[
          styles.content,
          // Both insets, not just the bottom. Android 15+ forces edge-to-edge and stops
          // resizing the window for the system bars, so a screen that only pads the
          // bottom puts its first line under the status bar.
          { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 32 },
        ]}>
        <Text style={styles.heading}>A couple of questions</Text>
        <Text style={styles.sub}>
          All of this is in Settings too, so skip anything you are not sure about.
        </Text>

        {discoverable.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>Your team is already here</Text>
            <View style={styles.card}>
              {discoverable.map((preview, i) => (
                <View key={preview.id} style={[styles.row, i > 0 && styles.rowDivider]}>
                  <RNMonogram
                    name={preview.name}
                    handle={preview.handle}
                    avatarUrl={preview.avatarUrl}
                    size={32}
                  />
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>{preview.name}</Text>
                    <Text style={styles.rowSub}>
                      {`${preview.memberCount} ${preview.memberCount === 1 ? 'member' : 'members'}`}
                    </Text>
                  </View>
                  {preview.requestPending ? (
                    <Text style={styles.pending}>Requested</Text>
                  ) : (
                    <Pressable
                      style={styles.chip}
                      android_ripple={{ color: '#FFFFFF22', borderless: false }}
                      accessibilityRole="button"
                      onPress={() => join(preview)}>
                      <Text style={styles.chipText}>
                        {preview.joinMode === 'auto_join' ? 'Join' : 'Ask to join'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </View>
            <Text style={styles.footer}>
              Matched on your email domain. You can also join later from Settings.
            </Text>
          </>
        ) : null}

        <Text style={styles.sectionTitle}>Do you write code?</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Show Code</Text>
            </View>
            <Switch
              value={codeOn}
              onValueChange={() => toggleSlot(CODE_KEY)}
              accessibilityLabel="Show Code on the tab bar"
              thumbColor={codeOn ? C.onAccent : '#8A8A8F'}
              trackColor={{ false: C.outline, true: C.accent }}
            />
          </View>
        </View>
        <Text style={styles.footer}>
          With a connected computer, Lucid can work in your approved repos. Off just means it is not
          on the tab bar, it stays in the menu behind the chevron either way.
        </Text>

        <Text style={styles.sectionTitle}>Notifications</Text>
        <View style={styles.card}>
          <Pressable
            style={styles.row}
            android_ripple={{ color: '#FFFFFF14' }}
            accessibilityRole="button"
            accessibilityState={{ disabled: notificationsAsked }}
            onPress={handleNotifications}>
            {notificationsAsked ? (
              <CircleCheck size={iconSize} color={C.accent} />
            ) : (
              <Bell size={iconSize} color={C.accent} />
            )}
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>
                {notificationsAsked ? 'Asked' : 'Allow notifications'}
              </Text>
            </View>
          </Pressable>
        </View>
        <Text style={styles.footer}>
          For things assigned to you, and comments on what you own. Everything shows up under
          Activity whether or not you allow these.
        </Text>

        <Text style={styles.sectionTitle}>OPTIONAL COMPUTER</Text>
        <Text style={styles.footer}>
          Tasks, projects, collaboration, and journal storage work through Lucidity without a
          computer. Connect one for AI conversations, local files, coding, and scheduled agent work.
        </Text>
        <Pressable
          accessibilityRole="button"
          style={styles.row}
          onPress={() => router.push('/connect-computer')}>
          <Text style={styles.rowTitle}>Connect a computer</Text>
        </Pressable>
        <Pressable
          style={styles.cta}
          android_ripple={{ color: '#00000022' }}
          accessibilityRole="button"
          onPress={handleDone}>
          <Text style={styles.ctaText}>{joinPending ? 'One moment…' : 'Use Lucidity now'}</Text>
        </Pressable>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 16 },
  heading: { color: C.text, fontSize: 24, fontWeight: '600', marginBottom: 6 },
  sub: { color: C.muted, fontSize: 15, lineHeight: 21, marginBottom: 28 },
  sectionTitle: {
    color: C.muted,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  // Material groups rows into one rounded surface rather than iOS's inset card with hairlines.
  card: { backgroundColor: C.surface, borderRadius: 16, overflow: 'hidden' },
  // 56 is Material's one-line list-item height, and it is also the 48dp minimum touch target
  // with room to spare, which the iOS screen's plain-style buttons do not guarantee.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    minHeight: 56,
  },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.outline },
  rowText: { flex: 1, paddingVertical: 10 },
  rowTitle: { color: C.text, fontSize: 16 },
  rowSub: { color: C.muted, fontSize: 13, marginTop: 2 },
  pending: { color: C.muted, fontSize: 14 },
  chip: {
    backgroundColor: C.surfaceHigh,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.outline,
    paddingHorizontal: 16,
    minHeight: 40,
    justifyContent: 'center',
  },
  chipText: { color: C.accent, fontSize: 14, fontWeight: '500' },
  footer: {
    color: C.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
    marginBottom: 28,
    marginHorizontal: 4,
  },
  cta: {
    backgroundColor: C.accent,
    borderRadius: 20,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  ctaText: { color: C.onAccent, fontSize: 16, fontWeight: '600' },
});
