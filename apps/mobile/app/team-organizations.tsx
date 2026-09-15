import * as React from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Check, Search } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useTeamsStore } from '@/stores/teamsStore';
import { filterOrganizations, teamOrganization, TEAM_ROLE_LABELS } from '@/lib/teams';
import { FONTS } from '@/lib/fonts';
import { READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { RNMonogram } from '@/components/native/RNMonogram';
import { teamsColors, TeamsState } from '@/components/teams/teams-overview';

export default function TeamOrganizationsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const c = teamsColors(colorScheme === 'dark' ? 'dark' : 'light');
  const { data: organizations = [], isPending, isError, refetch } = useOrganizations();
  const selectedId = useTeamsStore((state) => state.organizationId);
  const select = useTeamsStore((state) => state.selectOrganization);
  const current = teamOrganization(organizations, selectedId);
  const [search, setSearch] = React.useState('');
  const filtered = React.useMemo(
    () => filterOrganizations(organizations, search),
    [organizations, search]
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Switch organization',
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close organization selector"
              onPress={() => router.back()}
              hitSlop={12}>
              <Text style={[styles.action, { color: c.accent }]}>Done</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        style={{ flex: 1, backgroundColor: c.background }}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={filtered}
        keyExtractor={(org) => org.id}
        extraData={current?.id}
        ListHeaderComponent={
          <View style={[styles.header, { backgroundColor: c.background }]}>
            <Text selectable style={[styles.description, { color: c.mutedForeground }]}>
              Choose whose shared work you want to see.
            </Text>
            <View style={[styles.search, { backgroundColor: c.surface }]}>
              <Search size={19} color={c.mutedForeground} />
              <TextInput
                accessibilityLabel="Search organizations"
                placeholder="Search by name or @handle"
                placeholderTextColor={c.mutedForeground}
                value={search}
                onChangeText={setSearch}
                autoCapitalize="none"
                autoCorrect={false}
                clearButtonMode="while-editing"
                returnKeyType="search"
                style={[styles.input, { color: c.foreground }]}
              />
            </View>
          </View>
        }
        stickyHeaderIndices={[0]}
        renderItem={({ item: org }) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: org.id === current?.id }}
            accessibilityLabel={`${org.name}, @${org.handle}${org.id === current?.id ? ', selected' : ''}`}
            onPress={() => {
              select(org.id);
              router.back();
            }}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: pressed || org.id === current?.id ? c.surface : c.background },
            ]}>
            <RNMonogram name={org.name} handle={org.handle} avatarUrl={org.avatarUrl} size={40} />
            <View style={styles.copy}>
              <Text numberOfLines={2} style={[styles.name, { color: c.foreground }]}>
                {org.name}
              </Text>
              <Text numberOfLines={1} style={[styles.description, { color: c.mutedForeground }]}>
                @{org.handle}
                {org.viewerRole ? ` · ${TEAM_ROLE_LABELS[org.viewerRole]}` : ''}
              </Text>
            </View>
            {org.id === current?.id ? <Check size={21} color={c.accent} /> : null}
          </Pressable>
        )}
        ListEmptyComponent={
          isPending ? (
            <TeamsState title="Loading organizations…" loading colors={c} />
          ) : isError ? (
            <TeamsState
              title="Couldn't load organizations"
              action="Try again"
              onPress={() => {
                void refetch();
              }}
              colors={c}
            />
          ) : (
            <TeamsState
              title={search.trim() ? 'No matching organizations' : 'No organizations yet'}
              detail={
                search.trim()
                  ? 'Try another name or @handle.'
                  : 'Join or create an organization to work with a team.'
              }
              colors={c}
            />
          )
        }
        ListFooterComponent={
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/organizations')}
            style={styles.footer}>
            <Text style={[styles.action, { color: c.accent }]}>Find or create an organization</Text>
          </Pressable>
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: READABLE_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: 20,
  },
  header: { paddingTop: 12, paddingBottom: 16, gap: 18 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  input: { flex: 1, minHeight: 48, fontFamily: FONTS.regular, fontSize: 15, paddingVertical: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 80,
    padding: 14,
    borderRadius: 16,
  },
  copy: { flex: 1, gap: 4, minWidth: 0 },
  name: { fontFamily: FONTS.semibold, fontSize: 16, lineHeight: 22 },
  description: { fontFamily: FONTS.regular, fontSize: 14, lineHeight: 20 },
  action: { fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 22 },
  footer: { alignItems: 'center', paddingVertical: 22 },
});
