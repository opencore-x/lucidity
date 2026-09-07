import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Monogram } from '@/components/native/Monogram';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import type { OrganizationPreview } from '@lucidity/shared';

// The join mutation has no SwiftUI in it and both platforms want the same one, so it lives in
// `joinDiscoverable` and both this file and `DiscoverOrg.tsx` re-export it. A twin cannot import
// './DiscoverOrg' to get at it: Metro resolves the platform extension first and that specifier
// comes back here. `WelcomeScreen.android.tsx` already imports `useJoinDiscoverable` from
// '@/components/native/DiscoverOrg', which on Android is this file, so the re-export is
// load-bearing rather than tidiness.
export * from './joinDiscoverable';

/**
 * Android twin of the discoverable-org row.
 *
 * Every affordance of the iOS row survives: the avatar, the name, the member count that lets
 * you tell the real Neucleosoft from someone's test org, "Join" against "Ask to join" so the
 * label says which one tapping does, "Requested" in place of the button once you have asked,
 * and the whole row going quiet while a join is in flight.
 *
 * The button is the one thing that changes shape. iOS gets a bordered SwiftUI `Button` from the
 * platform; here it is a Material filled-tonal button, which is the right weight for a
 * secondary action sitting inside a list row, with a ripple because a press with no ripple is
 * the first thing an Android user notices. The label carries the accent rather than the fill,
 * since a greyscale palette has no coloured container to spend.
 *
 * No padding of its own. The row renders inside a `Section`, which supplies the row insets on
 * both platforms, and adding more here stacks two lots of it.
 */
export function DiscoverOrgRow({
  preview,
  onJoin,
  pending,
}: {
  preview: OrganizationPreview;
  onJoin: () => void;
  pending: boolean;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const colors = COLORS[colorScheme];
  const label = preview.joinMode === 'auto_join' ? 'Join' : 'Ask to join';

  return (
    <View style={styles.row}>
      <Monogram
        name={preview.name}
        handle={preview.handle}
        avatarUrl={preview.avatarUrl}
        size={28}
      />
      {/* `flex: 1` is the `Spacer` from the iOS row: it takes the slack so the trailing
          control sits against the edge, and it lets a long org name truncate rather than
          push the button off screen. */}
      <View style={styles.text}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.foreground }]}>
          {preview.name}
        </Text>
        <Text style={[styles.members, { color: colors.mutedForeground }]}>
          {`${preview.memberCount} ${preview.memberCount === 1 ? 'member' : 'members'}`}
        </Text>
      </View>
      {preview.requestPending ? (
        <Text style={[styles.requested, { color: colors.mutedForeground }]}>Requested</Text>
      ) : (
        <Pressable
          onPress={onJoin}
          disabled={pending}
          accessibilityRole="button"
          accessibilityLabel={`${label} ${preview.name}`}
          accessibilityState={{ disabled: pending }}
          android_ripple={{ color: dark ? '#FFFFFF22' : '#00000018' }}
          style={[
            styles.join,
            {
              backgroundColor: dark ? '#FFFFFF14' : '#00000010',
              // Same 0.4 the shim gives a `disabled` modifier, so a control that goes quiet
              // here looks like one that goes quiet on a screen nobody has twinned yet.
              opacity: pending ? 0.4 : 1,
            },
          ]}>
          <Text style={[styles.joinLabel, { color: ANDROID_ACCENT[colorScheme] }]}>{label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, gap: 1 },
  name: { fontSize: 16 },
  members: { fontSize: 13 },
  requested: { fontSize: 15 },
  join: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    // Clipped, or the ripple squares off the corners it is meant to fill.
    overflow: 'hidden',
  },
  joinLabel: { fontSize: 15, fontWeight: '500' },
});
