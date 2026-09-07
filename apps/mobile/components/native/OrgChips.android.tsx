import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Monogram } from '@/components/native/Monogram';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import type { OrgRole, ProjectVisibility } from '@lucidity/shared';

const CHIP_FONT = 12;

/**
 * Android twin of the small chips the org surfaces are built from.
 *
 * Nothing here is selectable, which is worth saying because the name reads like it might be:
 * these are badges, not a segmented control. A role chip, the org a thing belongs to, and a
 * visibility glyph. So this is a row of static tonal pills rather than Material's chip
 * component, and there is no @expo/ui dependency in it at all.
 *
 * The iOS chip is a glass capsule. Glass has no Android counterpart and no way to fake it, so
 * the pill is a translucent tonal fill instead, the same treatment `HeaderGlassButton`'s twin
 * uses. Translucent rather than one of the shim's named tonal steps on purpose: a chip lands on
 * a list row, a card and a task row without knowing which, and a fill that borrows whatever is
 * behind it reads correctly on all three.
 */
function useChipTone() {
  const { colorScheme } = useColorScheme();
  return {
    fill: colorScheme === 'dark' ? '#FFFFFF14' : '#00000010',
    muted: COLORS[colorScheme].mutedForeground,
  };
}

function Chip({ children }: { children: React.ReactNode }) {
  const { fill } = useChipTone();
  return <View style={[styles.chip, { backgroundColor: fill }]}>{children}</View>;
}

/**
 * Owner / Admin / Member / Guest.
 *
 * Only owner and admin get colour: those two can change things, and that's the
 * distinction worth spending colour on. Member is the default and reads as
 * unremarkable on purpose; guest is muted because it's a narrower kind of
 * belonging rather than a lesser one.
 *
 * The two hexes survive the greyscale Android palette deliberately. `ANDROID_ACCENT` is the
 * brand accent, and it is neutral because the mark has no colour yet; a role is a status, and
 * a status that means the same thing on both platforms should look the same on both. Colour
 * here is also the whole signal, since nothing else on the chip distinguishes an owner.
 */
const ROLE_STYLE: Record<OrgRole, { label: string; color: string | null }> = {
  owner: { label: 'Owner', color: '#F59E0B' },
  admin: { label: 'Admin', color: '#0A84FF' },
  member: { label: 'Member', color: null },
  guest: { label: 'Guest', color: null },
};

export function OrgRoleChip({ role }: { role: OrgRole }) {
  const { muted } = useChipTone();
  const style = ROLE_STYLE[role];
  // Never `color: undefined` on a `<Text>`: React Native draws that flat black rather than the
  // adaptive label colour, which is invisible on the dark scheme this app defaults to.
  return (
    <Chip>
      <Text style={[styles.label, { color: style.color ?? muted }]}>{style.label}</Text>
    </Chip>
  );
}

/**
 * The org a thing belongs to: avatar plus name, for the places a section header
 * can't do the qualifying. Today and Week are flat lists, so a row there needs
 * to say where it came from; the Projects screen doesn't, because its section
 * header already did.
 */
export function OrgChip({
  name,
  handle,
  avatarUrl,
}: {
  name: string;
  handle?: string | null;
  avatarUrl?: string | null;
}) {
  const { muted } = useChipTone();
  return (
    <Chip>
      <Monogram name={name} handle={handle} avatarUrl={avatarUrl} size={13} />
      <Text style={[styles.label, { color: muted }]}>{name}</Text>
    </Chip>
  );
}

/**
 * Private projects get nothing, which is the default and the quiet state. Only
 * the two that mean "someone else can see this" are worth a glyph.
 */
const VISIBILITY_GLYPH: Partial<
  Record<ProjectVisibility, { systemName: string; label: string }>
> = {
  shared: { systemName: 'person.2.fill', label: 'Shared' },
  public: { systemName: 'globe', label: 'Public' },
};

export function ProjectVisibilityChip({ visibility }: { visibility: ProjectVisibility }) {
  const { muted } = useChipTone();
  const glyph = VISIBILITY_GLYPH[visibility];
  if (!glyph) return null;
  // 11 rather than the iOS 10 inside a 12pt frame: a lucide glyph is a stroked square drawn to
  // its box, where an SF Symbol carries its own optical padding, so matching the number would
  // draw noticeably smaller than the symbol it replaces.
  return (
    <Chip>
      <SfIcon name={glyph.systemName} size={11} color={muted} />
      <Text style={[styles.label, { color: muted }]}>{glyph.label}</Text>
    </Chip>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  label: { fontSize: CHIP_FONT },
});
