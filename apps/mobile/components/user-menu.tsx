import * as React from 'react';
import { Host, Menu, Section, Button, Image, Text, ZStack } from '@expo/ui/swift-ui';
import { frame, glassEffect, resizable, clipShape } from '@/lib/ui/modifiers';
import { useAuth, useUser } from '@clerk/clerk-expo';
import { useRouter } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useRemoteImageUri } from '@/hooks/useRemoteImageUri';
import { useMe } from '@/hooks/useMe';

const AVATAR_SIZE = 36;

function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/**
 * The header account menu — a native @expo/ui `Menu` whose trigger is the user's
 * avatar (the downloaded Clerk photo, or a glass circle of initials while it loads /
 * if none). Replaces the old @rn-primitives popover, so it adapts to dark mode and
 * sits as a native sibling to the header glass buttons.
 */
export function UserMenu() {
  const { user } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();
  const { colorScheme, setColorScheme } = useColorScheme();

  const dark = colorScheme === 'dark';
  const email = user?.emailAddresses[0]?.emailAddress ?? '';
  const displayName = user?.fullName || email || 'Account';
  const avatarUri = useRemoteImageUri(user?.imageUrl);

  // Your own profile had no entry point anywhere — every route to /profile came from
  // someone ELSE's row or thread. The screen already handles the self case; it just
  // couldn't be reached. This menu is where "your account" lives, so it belongs here.
  //
  // Only offered once a handle exists, because that's what the route keys on. Someone
  // who hasn't been through the gate has nothing to show yet.
  //
  // The menu deliberately has no name/email header: a UIMenu section title is plain
  // grey caption text with no avatar, so it read as a label rather than as "you", and
  // it repeated what the avatar you just tapped already says. Name, @handle and email
  // belong on the profile, which is one tap away.
  const myHandle = useMe().data?.handle ?? null;

  const onToggleTheme = () => setColorScheme(dark ? 'light' : 'dark');
  const onProfile = () => {
    if (myHandle) router.push(`/profile/${myHandle}`);
  };
  const onSettings = () => router.push('/settings');
  const onSignOut = () => {
    void signOut();
  };

  const avatarLabel = avatarUri ? (
    <Image
      uiImage={avatarUri}
      modifiers={[
        resizable(),
        frame({ width: AVATAR_SIZE, height: AVATAR_SIZE }),
        clipShape('circle'),
      ]}
    />
  ) : (
    <ZStack
      modifiers={[
        frame({ width: AVATAR_SIZE, height: AVATAR_SIZE }),
        glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
      ]}>
      <Text>{getInitials(displayName)}</Text>
    </ZStack>
  );

  return (
    <Host matchContents colorScheme={dark ? 'dark' : 'light'}>
      <Menu label={avatarLabel}>
        <Section>
          {myHandle ? (
            <Button
              label={`@${myHandle}`}
              systemImage="person.crop.circle"
              onPress={onProfile}
            />
          ) : null}
          <Button
            label={dark ? 'Light Mode' : 'Dark Mode'}
            systemImage={dark ? 'sun.max.fill' : 'moon.fill'}
            onPress={onToggleTheme}
          />
          <Button label="Settings" systemImage="gearshape.fill" onPress={onSettings} />
        </Section>
        <Button
          label="Sign Out"
          systemImage="rectangle.portrait.and.arrow.right"
          role="destructive"
          onPress={onSignOut}
        />
      </Menu>
    </Host>
  );
}
