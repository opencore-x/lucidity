import * as React from 'react';
import { useFocusEffect } from 'expo-router';
import { create } from 'zustand';
import type { CommandScreen, OnScreenItem } from '@lucidity/shared';

/**
 * What the focused screen shows, top to bottom, for Jev commands.
 *
 * "Show me the first task here" only means something if Jev knows what "here" is, and nothing
 * else in the app knows the order a list screen actually drew. Each list screen publishes its
 * rows while it is focused and withdraws them when it loses focus, so a screen that publishes
 * nothing reads as an empty screen rather than as the last list you saw.
 */
export const useCommandScreenStore = create<{
  screen: CommandScreen | null;
  /**
   * Every row as drawn, the virtual Inbox included, for "open the first project" on the phone.
   * `screen` leaves the Inbox out because the API only takes real ids, and counting from it made
   * "the first project" open the second row.
   */
  shown: readonly OnScreenItem[];
}>()(() => ({ screen: null, shown: [] }));

type Row = { id: string; title?: string; name?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useCommandScreen(
  name: string,
  title: string | undefined,
  kind: CommandScreen['items'][number]['kind'],
  rows: readonly Row[],
  /** The project or milestone this screen is: where a task said here should go. */
  place: { projectId?: string | null; milestoneId?: string | null } = {}
) {
  const { projectId, milestoneId } = place;
  const screen = React.useMemo<CommandScreen>(
    () => ({
      name,
      ...(title ? { title } : {}),
      ...(projectId && UUID.test(projectId) ? { projectId } : {}),
      ...(milestoneId && UUID.test(milestoneId) ? { milestoneId } : {}),
      // The virtual Inbox row has no real id, and the API only accepts real ones.
      items: rows
        .filter((r) => UUID.test(r.id))
        // What's actually visible is all "here" can mean, and every row costs the interpreter.
        .slice(0, 15)
        .map((r) => ({ kind, id: r.id, title: r.title ?? r.name ?? '' })),
    }),
    [name, title, kind, rows, projectId, milestoneId]
  );
  const shown = React.useMemo(
    () => rows.slice(0, 50).map((r): OnScreenItem => ({ kind, id: r.id, title: r.title ?? r.name ?? '' })),
    [kind, rows]
  );
  useFocusEffect(
    React.useCallback(() => {
      useCommandScreenStore.setState({ screen, shown });
      return () => {
        if (useCommandScreenStore.getState().screen === screen) useCommandScreenStore.setState({ screen: null, shown: [] });
      };
    }, [screen, shown])
  );
}

/**
 * The organization the focused screen is about (a Team page, an organization's profile, its
 * standups or procurement), so "open procurement" opens that one's.
 */
export const useCommandOrganizationStore = create<{ organizationId: string | null }>()(() => ({ organizationId: null }));

export function useCommandOrganization(organizationId: string | null | undefined) {
  useFocusEffect(
    React.useCallback(() => {
      if (!organizationId) return;
      useCommandOrganizationStore.setState({ organizationId });
      return () => {
        if (useCommandOrganizationStore.getState().organizationId === organizationId)
          useCommandOrganizationStore.setState({ organizationId: null });
      };
    }, [organizationId])
  );
}
