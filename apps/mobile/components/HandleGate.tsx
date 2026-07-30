import * as React from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { useClaimHandle, useHandleAvailability } from '@/hooks/useMe';
import { normalizeHandle, HANDLE_MIN_LENGTH } from '@lucidity/shared';

const BLUE = '#0A84FF';
const RED = '#FF453A';
const GREEN = '#30D158';
const MUTED = '#8E8E93';

/** Pause after typing stops before asking the server. The availability endpoint is
 *  rate-limited to 60/min, so a per-keystroke check would burn the budget in about a
 *  minute of normal typing — and the answer for a half-typed handle is useless anyway. */
const DEBOUNCE_MS = 400;

/**
 * The "choose your @handle" picker.
 *
 * Two callers, one component. As a GATE it stands in for a social screen while the
 * signed-in user has no handle — there's nothing coherent to show in Chat until one
 * exists, hence a gate rather than a dismissible prompt. As a RENAME it's the same
 * picker with different copy, because the fiddly parts (availability debounce, the
 * "will be saved as @…" preview, taken/reserved verdicts) are exactly what two copies
 * would drift apart on.
 *
 * Normalises locally with the same `normalizeHandle` the server uses, so the preview
 * under the field is exactly what would be stored rather than an approximation that
 * could disagree with it.
 */
export function HandleGate({
  onClaimed,
  title = 'Pick your handle',
  subtitle = 'This is how people find you and start a chat. You can change it later.',
  submitLabel = 'Continue',
}: {
  /** Receives the canonical handle that was actually saved — the rename caller needs
   *  it to send you to the right profile afterwards. */
  onClaimed?: (handle: string) => void;
  title?: string;
  subtitle?: string;
  submitLabel?: string;
}) {
  const { colorScheme: scheme } = useColorScheme();
  const [raw, setRaw] = React.useState('');
  const [debounced, setDebounced] = React.useState<string | null>(null);

  const canonical = normalizeHandle(raw);
  const longEnough = canonical.length >= HANDLE_MIN_LENGTH;

  // Only ever sets, never clears. Clearing here would mean a setState directly in an
  // effect body; instead a stale value is made harmless by `answerIsCurrent` below,
  // which discards any verdict that isn't for the text on screen right now.
  React.useEffect(() => {
    if (!longEnough) return;
    const t = setTimeout(() => setDebounced(canonical), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [canonical, longEnough]);

  const availability = useHandleAvailability(debounced);
  const claim = useClaimHandle();

  // Only trust the answer if it's for what's currently typed. Without this check the
  // previous handle's verdict shows against the new text for a moment, which is how you
  // get a green tick on a name that's actually taken.
  const answerIsCurrent =
    availability.data?.handle === canonical ||
    (debounced === canonical && availability.data?.available === false);
  const verdict = answerIsCurrent ? availability.data : undefined;

  // `longEnough` is part of the gate, not just the message: without it a verdict left
  // over from a longer handle could keep the button enabled after the user deletes back
  // down to two characters.
  const available = longEnough && verdict?.available === true;
  const reason = longEnough ? verdict?.reason : undefined;

  const onSubmit = React.useCallback(() => {
    if (!available) return;
    claim.mutate(canonical, { onSuccess: () => onClaimed?.(canonical) });
  }, [available, canonical, claim, onClaimed]);

  return (
    <View
      style={{
        flex: 1,
        paddingHorizontal: 28,
        justifyContent: 'center',
        backgroundColor: COLORS[scheme].background,
      }}>
      <Text
        style={{
          fontSize: 28,
          fontWeight: '700',
          color: COLORS[scheme].foreground,
          marginBottom: 8,
        }}>
        {title}
      </Text>
      <Text style={{ fontSize: 15, color: MUTED, marginBottom: 28 }}>{subtitle}</Text>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 12,
          paddingHorizontal: 14,
          backgroundColor: 'rgba(120,120,128,0.16)',
        }}>
        <Text style={{ fontSize: 18, color: MUTED }}>@</Text>
        <TextInput
          value={raw}
          onChangeText={setRaw}
          placeholder="handle"
          placeholderTextColor={MUTED}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          maxLength={40}
          style={{
            flex: 1,
            paddingVertical: 14,
            paddingLeft: 4,
            fontSize: 18,
            color: COLORS[scheme].foreground,
          }}
          onSubmitEditing={onSubmit}
        />
        {debounced && availability.isFetching ? <ActivityIndicator /> : null}
      </View>

      <View style={{ minHeight: 40, paddingTop: 10 }}>
        {!longEnough && canonical.length > 0 ? (
          <Text style={{ color: MUTED, fontSize: 13 }}>
            {`At least ${HANDLE_MIN_LENGTH} characters.`}
          </Text>
        ) : reason ? (
          <Text style={{ color: RED, fontSize: 13 }}>{reason}</Text>
        ) : verdict && !available ? (
          <Text style={{ color: RED, fontSize: 13 }}>
            {`@${canonical} is taken.`}
          </Text>
        ) : available ? (
          <Text style={{ color: GREEN, fontSize: 13 }}>
            {`@${canonical} is available.`}
          </Text>
        ) : canonical !== raw.trim() && canonical.length > 0 ? (
          // Say what will actually be stored when it differs from what was typed, so
          // "@Ankit" becoming "ankit" isn't a surprise after the fact.
          <Text style={{ color: MUTED, fontSize: 13 }}>
            {`Will be saved as @${canonical}`}
          </Text>
        ) : null}
      </View>

      {claim.isError ? (
        <Text style={{ color: RED, fontSize: 13, marginBottom: 10 }}>
          {claim.error instanceof Error
            ? claim.error.message
            : 'Could not save that handle.'}
        </Text>
      ) : null}

      <Pressable
        onPress={onSubmit}
        disabled={!available || claim.isPending}
        style={{
          marginTop: 8,
          paddingVertical: 15,
          borderRadius: 12,
          alignItems: 'center',
          backgroundColor: available ? BLUE : 'rgba(120,120,128,0.2)',
        }}>
        {claim.isPending ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>
            {submitLabel}
          </Text>
        )}
      </Pressable>
    </View>
  );
}
