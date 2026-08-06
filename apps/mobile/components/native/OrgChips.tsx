import * as React from 'react';
import { HStack, Text, Image } from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  padding,
  glassEffect,
  frame,
} from '@/lib/ui/modifiers';
import { Monogram } from '@/components/native/Monogram';
import type { OrgRole, ProjectVisibility } from '@lucidity/shared';

const MUTED = '#8E8E93';
const CHIP_FONT = 12;

/**
 * The small glass chips the org surfaces are built from.
 *
 * Kept in one file because they have to look like each other — a role chip on a
 * profile and a role chip on a roster reading differently is the sort of drift
 * that makes a UI feel assembled rather than designed. Same shape as the meta
 * chips on a task row.
 */
const CHIP_MODS = [
  padding({ horizontal: 8, vertical: 3 }),
  glassEffect({ glass: { variant: 'regular' } }),
];

/**
 * Owner / Admin / Member / Guest.
 *
 * Only owner and admin get colour: those two can change things, and that's the
 * distinction worth spending colour on. Member is the default and reads as
 * unremarkable on purpose; guest is muted because it's a narrower kind of
 * belonging rather than a lesser one.
 */
const ROLE_STYLE: Record<OrgRole, { label: string; color: string }> = {
  owner: { label: 'Owner', color: '#F59E0B' },
  admin: { label: 'Admin', color: '#0A84FF' },
  member: { label: 'Member', color: MUTED },
  guest: { label: 'Guest', color: MUTED },
};

export function OrgRoleChip({ role }: { role: OrgRole }) {
  const style = ROLE_STYLE[role];
  return (
    <HStack modifiers={CHIP_MODS}>
      <Text modifiers={[font({ size: CHIP_FONT }), foregroundStyle(style.color)]}>
        {style.label}
      </Text>
    </HStack>
  );
}

/**
 * The org a thing belongs to — avatar plus name, for the places a section header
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
  return (
    <HStack spacing={4} modifiers={CHIP_MODS}>
      <Monogram name={name} handle={handle} avatarUrl={avatarUrl} size={13} />
      <Text modifiers={[font({ size: CHIP_FONT }), foregroundStyle(MUTED)]}>{name}</Text>
    </HStack>
  );
}

/**
 * Private projects get nothing — that's the default and the quiet state. Only
 * the two that mean "someone else can see this" are worth a glyph.
 */
const VISIBILITY_GLYPH: Partial<
  Record<ProjectVisibility, { systemName: string; label: string }>
> = {
  shared: { systemName: 'person.2.fill', label: 'Shared' },
  public: { systemName: 'globe', label: 'Public' },
};

export function ProjectVisibilityChip({ visibility }: { visibility: ProjectVisibility }) {
  const glyph = VISIBILITY_GLYPH[visibility];
  if (!glyph) return null;
  return (
    <HStack spacing={4} modifiers={CHIP_MODS}>
      <Image
        systemName={glyph.systemName as never}
        size={10}
        color={MUTED}
        modifiers={[frame({ width: 12, alignment: 'center' })]}
      />
      <Text modifiers={[font({ size: CHIP_FONT }), foregroundStyle(MUTED)]}>
        {glyph.label}
      </Text>
    </HStack>
  );
}
