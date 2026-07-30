import * as React from 'react';
import { View, ActivityIndicator, Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  Spacer,
  Image,
  Button,
  TextField,
  Text as UIText,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  frame,
  foregroundStyle,
  font,
  padding,
  buttonStyle,
  textFieldStyle,
  lineLimit,
  disabled,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { BIO_MAX_LENGTH, normalizeBio } from '@lucidity/shared';
import { useMe, useUpdateProfile } from '@/hooks/useMe';
import type { Me } from '@/api/social';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';
const RED = '#FF453A';

/**
 * The form itself, mounted only once `me` has loaded.
 *
 * Split from the screen because `useNativeState` seeds the SwiftUI field once, at mount:
 * rendering it against a still-loading user would bind the field to '' and then leave it
 * there after the real name arrived — an empty Name box that silently blanks your name
 * if you hit Save.
 */
function EditProfileForm({ me }: { me: Me }) {
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();
  const update = useUpdateProfile();

  const nameState = useNativeState(me.name);
  const bioState = useNativeState(me.bio ?? '');

  // The native field owns the text; these mirror it on the JS side so Save has
  // something to send and the counter/dirty check can re-render.
  const [name, setName] = React.useState(me.name);
  const [bio, setBio] = React.useState(me.bio ?? '');

  const trimmedName = name.trim();
  const canonicalBio = normalizeBio(bio);
  const nameTooShort = trimmedName.length < 2;
  const bioTooLong = (canonicalBio?.length ?? 0) > BIO_MAX_LENGTH;

  const dirty = trimmedName !== me.name || canonicalBio !== (me.bio ?? null);
  const canSave = dirty && !nameTooShort && !bioTooLong && !update.isPending;

  const onSave = React.useCallback(() => {
    if (!canSave) return;
    update.mutate(
      { name: trimmedName, bio: canonicalBio },
      {
        onSuccess: () => router.back(),
        onError: (err: unknown) =>
          Alert.alert(
            'Could not save',
            err instanceof Error ? err.message : 'Please try again',
          ),
      },
    );
  }, [canSave, trimmedName, canonicalBio, update, router]);

  // Counted against the canonical form, so trailing spaces don't tick the number up
  // toward a limit they won't actually count against.
  const remaining = BIO_MAX_LENGTH - (canonicalBio?.length ?? 0);

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List modifiers={[listStyle('insetGrouped')]}>
        <Section
          title="Name"
          footer={
            nameTooShort ? (
              <UIText>{'A name needs at least two characters.'}</UIText>
            ) : (
              <UIText>{'Shown next to your @handle and on every message you send.'}</UIText>
            )
          }>
          <TextField
            text={nameState}
            placeholder="Your name"
            onTextChange={setName}
            modifiers={[textFieldStyle('plain'), frame({ maxWidth: Infinity })]}
          />
        </Section>

        <Section
          title="Bio"
          footer={
            <UIText>
              {`One line, ${BIO_MAX_LENGTH} characters. ${remaining} left.`}
            </UIText>
          }>
          <TextField
            text={bioState}
            placeholder="Designer · building calm software"
            axis="vertical"
            onTextChange={setBio}
            modifiers={[textFieldStyle('plain'), frame({ maxWidth: Infinity })]}
          />
        </Section>

        <Section
          footer={
            <UIText>
              {
                'Renaming frees your old @handle for anyone to claim, so a link someone saved can end up pointing at a different person.'
              }
            </UIText>
          }>
          <Button
            onPress={() => router.push('/profile/edit/handle')}
            modifiers={[buttonStyle('plain')]}>
            <HStack spacing={12}>
              <UIText>Handle</UIText>
              <Spacer />
              <UIText modifiers={[foregroundStyle(MUTED), lineLimit(1)]}>
                {me.handle ? `@${me.handle}` : 'Not set'}
              </UIText>
              <Image
                systemName="chevron.right"
                size={13}
                color={scheme === 'dark' ? '#5B5B5F' : '#C7C7CC'}
              />
            </HStack>
          </Button>
        </Section>

        <Section>
          {/* `disabled` is a modifier here, not a Button prop — @expo/ui's Button has
              no disabled prop at all, so passing one is silently ignored at runtime
              (and caught by tsc, which is the only reason it didn't ship tappable). */}
          <Button onPress={onSave} modifiers={[buttonStyle('plain'), disabled(!canSave)]}>
            <UIText
              modifiers={[
                // Named on both branches: an undefined colour renders flat black in RN
                // rather than the adaptive label colour, which vanishes in dark mode.
                foregroundStyle(canSave ? BLUE : MUTED),
                font({ size: 16, weight: 'semibold' }),
                frame({ maxWidth: Infinity, alignment: 'center' }),
                padding({ vertical: 4 }),
                // Extends the hit area to the whole row. Without it a plain-style
                // Button is only tappable where its label actually draws — here, the
                // ~40pt-wide word "Save" in a 370pt row, with dead space either side.
                contentShape(shapes.rectangle()),
              ]}>
              {update.isPending ? 'Saving…' : 'Save'}
            </UIText>
          </Button>
        </Section>

        {bioTooLong ? (
          <Section>
            <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
              {`Bio is ${-remaining} characters over.`}
            </UIText>
          </Section>
        ) : null}
      </List>
    </Host>
  );
}

export default function EditProfileScreen() {
  const { colorScheme: scheme } = useColorScheme();
  const me = useMe();

  return (
    <>
      <Stack.Screen options={{ title: 'Edit Profile', headerLargeTitle: false }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        {me.data ? (
          <EditProfileForm me={me.data} />
        ) : (
          <View style={[layout.flex1, { justifyContent: 'center' }]}>
            <ActivityIndicator />
          </View>
        )}
      </View>
    </>
  );
}
