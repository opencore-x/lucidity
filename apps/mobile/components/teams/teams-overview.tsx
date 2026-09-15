import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ArrowRight,
  Building2,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  MessageSquareText,
  Package,
  Settings2,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import type { Organization, Project } from '@lucidity/shared';
import { RNMonogram } from '@/components/native/RNMonogram';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import { canUseTeamTools, TEAM_ROLE_LABELS } from '@/lib/teams';

export function teamsColors(scheme: 'light' | 'dark') {
  return {
    ...COLORS[scheme],
    surface:
      Platform.OS === 'android' ? SURFACES[scheme].card : scheme === 'dark' ? '#1C1C1E' : '#F5F5F7',
    accent:
      Platform.OS === 'android'
        ? ANDROID_ACCENT[scheme]
        : scheme === 'dark'
          ? '#0A84FF'
          : '#007AFF',
  };
}

type Colors = ReturnType<typeof teamsColors>;

export function TeamsState({
  title,
  detail,
  action,
  onPress,
  loading = false,
  colors,
}: {
  title: string;
  detail?: string;
  action?: string;
  onPress?: () => void;
  loading?: boolean;
  colors: Colors;
}) {
  return (
    <View style={[styles.state, { backgroundColor: colors.surface }]}>
      {loading ? <ActivityIndicator color={colors.accent} /> : null}
      <Text selectable style={[styles.rowTitle, { color: colors.foreground }]}>
        {title}
      </Text>
      {detail ? (
        <Text selectable style={[styles.detail, { color: colors.mutedForeground }]}>
          {detail}
        </Text>
      ) : null}
      {action && onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} style={styles.textAction}>
          <Text style={[styles.actionLabel, { color: colors.accent }]}>{action}</Text>
          <ArrowRight size={16} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

function ActionRow({
  icon: Icon,
  title,
  detail,
  badge,
  onPress,
  colors,
  divider = false,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  badge?: string;
  onPress: () => void;
  colors: Colors;
  divider?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}${badge ? `. ${badge}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        pressed && { opacity: 0.6 },
      ]}>
      <View style={[styles.icon, { backgroundColor: colors.background }]}>
        <Icon size={21} strokeWidth={1.8} color={colors.accent} />
      </View>
      <View style={styles.rowCopy}>
        <View style={styles.rowHeading}>
          <Text style={[styles.rowTitle, { color: colors.foreground }]}>{title}</Text>
          {badge ? <Text style={[styles.badge, { color: colors.accent }]}>{badge}</Text> : null}
        </View>
        <Text style={[styles.detail, { color: colors.mutedForeground }]}>{detail}</Text>
      </View>
      <ChevronRight size={17} color={colors.mutedForeground} />
    </Pressable>
  );
}

function SectionHeading({
  title,
  count,
  action,
  onPress,
  colors,
}: {
  title: string;
  count?: number;
  action?: string;
  onPress?: () => void;
  colors: Colors;
}) {
  return (
    <View style={styles.sectionHeading}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.foreground }]}>
        {title}
        {count !== undefined ? (
          <Text style={{ color: colors.mutedForeground }}>{`  ${count}`}</Text>
        ) : null}
      </Text>
      {action && onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${action} ${title.toLowerCase()}`}
          onPress={onPress}
          hitSlop={8}>
          <Text style={[styles.actionLabel, { color: colors.accent }]}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export type TeamsOverviewProps = {
  scheme: 'light' | 'dark';
  organization?: Organization;
  organizationCount: number;
  loading: boolean;
  organizationError: boolean;
  projects: Project[];
  projectsLoading: boolean;
  projectsError: boolean;
  openRequests?: number;
  standupCount?: number;
  onSwitchOrganization: () => void;
  onOrganizations: () => void;
  onRetryOrganizations: () => void;
  onRetryProjects: () => void;
  onProject: (id: string) => void;
  onOrganization: () => void;
  onSettings: () => void;
  onRequests: () => void;
  onStandups: () => void;
};

/** Content only: navigation and queries live in the route, so loading and role states stay explicit. */
export function TeamsOverview(props: TeamsOverviewProps) {
  const { organization: org, projects, scheme } = props;
  const c = teamsColors(scheme);
  const role = org?.viewerRole;
  const canSwitch = props.organizationCount > 1;
  const preview = projects.slice(0, 4);

  return (
    <View style={styles.content}>
      <Text selectable style={[styles.intro, { color: c.mutedForeground }]}>
        A shared place for your projects, updates, and people.
      </Text>

      {props.organizationError ? (
        <TeamsState
          title="Couldn't load your organizations"
          detail="Try again to get the latest shared work."
          action="Try again"
          onPress={props.onRetryOrganizations}
          colors={c}
        />
      ) : null}

      {props.loading ? (
        <TeamsState title="Loading your teams…" loading colors={c} />
      ) : !org ? (
        !props.organizationError ? (
          <View style={[styles.welcome, { backgroundColor: c.surface }]}>
            <Users size={34} strokeWidth={1.6} color={c.accent} />
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>
              Work better together
            </Text>
            <Text selectable style={[styles.detail, { color: c.mutedForeground }]}>
              Join or create an organization to share projects, post updates, and work with your
              team.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={props.onOrganizations}
              style={[styles.primaryAction, { backgroundColor: c.accent }]}>
              <Text
                style={[
                  styles.actionLabel,
                  { color: Platform.OS === 'android' && scheme === 'dark' ? '#000000' : '#FFFFFF' },
                ]}>
                Find or create an organization
              </Text>
            </Pressable>
          </View>
        ) : null
      ) : (
        <>
          <Pressable
            disabled={!canSwitch}
            accessibilityRole={canSwitch ? 'button' : undefined}
            accessibilityLabel={
              canSwitch ? `Switch organization. Currently ${org.name}` : `Organization: ${org.name}`
            }
            accessibilityHint={
              canSwitch ? 'Opens a searchable list of your organizations' : undefined
            }
            onPress={props.onSwitchOrganization}
            style={({ pressed }) => [
              styles.organization,
              { borderColor: c.border },
              pressed && canSwitch && { backgroundColor: c.surface },
            ]}>
            <RNMonogram name={org.name} handle={org.handle} avatarUrl={org.avatarUrl} size={46} />
            <View style={styles.rowCopy}>
              <Text style={[styles.eyebrow, { color: c.mutedForeground }]}>Organization</Text>
              <Text numberOfLines={2} style={[styles.organizationName, { color: c.foreground }]}>
                {org.name}
              </Text>
              <Text numberOfLines={1} style={[styles.detail, { color: c.mutedForeground }]}>
                {role ? `${TEAM_ROLE_LABELS[role]} · ` : ''}@{org.handle}
              </Text>
            </View>
            {canSwitch ? <ChevronDown size={20} color={c.accent} /> : null}
          </Pressable>

          {canUseTeamTools(role) ? (
            <View style={styles.section}>
              <SectionHeading title="Updates & requests" colors={c} />
              <View style={[styles.card, { backgroundColor: c.surface }]}>
                <ActionRow
                  icon={MessageSquareText}
                  title="Standups"
                  detail="Share progress and blockers"
                  badge={
                    props.standupCount
                      ? `${props.standupCount} ${props.standupCount === 1 ? 'group' : 'groups'}`
                      : undefined
                  }
                  onPress={props.onStandups}
                  colors={c}
                />
                <ActionRow
                  icon={Package}
                  title="Requests"
                  detail="Track purchases and approvals"
                  badge={props.openRequests ? `${props.openRequests} open` : undefined}
                  onPress={props.onRequests}
                  colors={c}
                  divider
                />
              </View>
            </View>
          ) : role === 'guest' ? (
            <Text selectable style={[styles.detail, { color: c.mutedForeground }]}>
              You’re a guest. Here are the projects shared with you.
            </Text>
          ) : null}

          <View style={styles.section}>
            <SectionHeading
              title="Shared projects"
              count={!props.projectsLoading && !props.projectsError ? projects.length : undefined}
              action={projects.length > preview.length ? 'See all' : undefined}
              onPress={props.onOrganization}
              colors={c}
            />
            {props.projectsLoading ? (
              <TeamsState title="Loading shared projects…" loading colors={c} />
            ) : props.projectsError ? (
              <TeamsState
                title="Couldn't load projects"
                action="Try again"
                onPress={props.onRetryProjects}
                colors={c}
              />
            ) : !projects.length ? (
              <TeamsState
                title="No shared projects yet"
                detail={`Projects shared with ${org.name} will appear here.`}
                action="View organization"
                onPress={props.onOrganization}
                colors={c}
              />
            ) : (
              <View style={[styles.card, { backgroundColor: c.surface }]}>
                {preview.map((project, index) => (
                  <Pressable
                    key={project.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Open project ${project.name}`}
                    onPress={() => props.onProject(project.id)}
                    style={({ pressed }) => [
                      styles.row,
                      index > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: c.border,
                      },
                      pressed && { opacity: 0.6 },
                    ]}>
                    <View style={[styles.icon, { backgroundColor: c.background }]}>
                      <FolderKanban size={21} strokeWidth={1.8} color={project.color ?? c.accent} />
                    </View>
                    <View style={styles.rowCopy}>
                      <Text numberOfLines={2} style={[styles.rowTitle, { color: c.foreground }]}>
                        {project.name}
                      </Text>
                      {project.description || project.key ? (
                        <Text
                          numberOfLines={1}
                          style={[styles.detail, { color: c.mutedForeground }]}>
                          {project.description || project.key}
                        </Text>
                      ) : null}
                    </View>
                    <ChevronRight size={17} color={c.mutedForeground} />
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          <View style={styles.section}>
            <SectionHeading title="People & organization" colors={c} />
            <View style={[styles.card, { backgroundColor: c.surface }]}>
              <ActionRow
                icon={Users}
                title="People & profile"
                detail="Meet the team and view organization details"
                onPress={props.onOrganization}
                colors={c}
              />
              {role === 'owner' || role === 'admin' ? (
                <ActionRow
                  icon={Settings2}
                  title="Organization settings"
                  detail="Manage members, invitations, and access"
                  onPress={props.onSettings}
                  colors={c}
                  divider
                />
              ) : null}
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={props.onOrganizations}
            style={styles.organizationsLink}>
            <Building2 size={17} color={c.mutedForeground} />
            <Text style={[styles.actionLabel, { color: c.mutedForeground }]}>
              All organizations
            </Text>
            <ArrowRight size={15} color={c.mutedForeground} />
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 26 },
  intro: { fontFamily: FONTS.regular, fontSize: 16, lineHeight: 23, maxWidth: 430 },
  organization: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  organizationName: { fontFamily: FONTS.bold, fontSize: 21, lineHeight: 28 },
  eyebrow: { fontFamily: FONTS.medium, fontSize: 12, lineHeight: 17 },
  section: { gap: 11 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  sectionTitle: { fontFamily: FONTS.semibold, fontSize: 18, lineHeight: 25 },
  card: { borderRadius: 20, borderCurve: 'continuous', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 80 },
  rowCopy: { flex: 1, gap: 3, minWidth: 0 },
  rowHeading: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  rowTitle: { fontFamily: FONTS.semibold, fontSize: 16, lineHeight: 22 },
  detail: { fontFamily: FONTS.regular, fontSize: 13, lineHeight: 19 },
  badge: { fontFamily: FONTS.medium, fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  icon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  actionLabel: { fontFamily: FONTS.semibold, fontSize: 14, lineHeight: 20 },
  state: { padding: 20, borderRadius: 20, gap: 9 },
  textAction: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44 },
  welcome: { padding: 24, borderRadius: 24, gap: 14 },
  primaryAction: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 12,
  },
  organizationsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
  },
});
