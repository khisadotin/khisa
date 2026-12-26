import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import CoverSwipeDeck from '../src/components/CoverSwipeDeck';
import FormatPillToggle, { FILTER_OPTIONS } from '../src/components/FormatPillToggle';
import { listReleases } from '../src/db/client';
import { colors, radius, spacing, type } from '../src/theme';
import type { FormatFilter, Release, SortKey } from '../src/types';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'artist', label: 'Artist' },
  { value: 'title', label: 'Title' },
  { value: 'year', label: 'Year' },
];

function isFilter(value: unknown): value is FormatFilter {
  return value === 'all' || value === 'vinyl' || value === 'cd';
}

function HeaderIcon({
  name,
  label,
  onPress,
  active,
}: {
  name: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.headerIcon, (pressed || active) && styles.headerIconActive]}
    >
      <Ionicons name={name} size={21} color={colors.text} />
    </Pressable>
  );
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ format?: string; focus?: string }>();

  const [filter, setFilter] = useState<FormatFilter>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [releases, setReleases] = useState<Release[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [deckFocus, setDeckFocus] = useState<string | null>(null);

  const pendingFocus = useRef<{ id: string; filter: FormatFilter } | null>(null);
  const requestSeq = useRef(0);

  // Jump requests from the grid: /?format=vinyl&focus=<id>
  useEffect(() => {
    if (!params.focus) return;
    const nextFilter = isFilter(params.format) ? params.format : filter;
    pendingFocus.current = { id: params.focus, filter: nextFilter };
    setFilter(nextFilter);
    setSearch('');
    setDebouncedSearch('');
    router.setParams({ focus: undefined, format: undefined });
    // `filter` is intentionally read once here; including it would re-trigger the jump.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.focus, params.format]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    const rows = await listReleases({ format: filter, search: debouncedSearch, sort });
    if (seq !== requestSeq.current) return;
    setReleases(rows);
    setLoaded(true);

    const pending = pendingFocus.current;
    if (pending && pending.filter === filter) {
      pendingFocus.current = null;
      if (rows.some((row) => row.id === pending.id)) setDeckFocus(pending.id);
    }
  }, [filter, debouncedSearch, sort]);

  // Reload whenever the screen regains focus (after add, edit, delete, restore) or a query changes.
  useFocusEffect(
    useCallback(() => {
      load().catch((error: unknown) => console.warn('Could not load releases', error));
    }, [load]),
  );

  const openRelease = useCallback((release: Release) => {
    router.push({ pathname: '/release/[id]', params: { id: release.id } });
  }, []);

  const clearDeckFocus = useCallback(() => setDeckFocus(null), []);

  const isFiltered = debouncedSearch.trim().length > 0 || filter !== 'all';

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>Crate</Text>
          {loaded && (
            <Text style={styles.subtitle}>
              {releases.length} {releases.length === 1 ? 'release' : 'releases'}
            </Text>
          )}
        </View>
        <View style={styles.headerIcons}>
          <HeaderIcon
            name="search"
            label="Search and sort"
            active={showSearch}
            onPress={() => setShowSearch((value) => !value)}
          />
          <HeaderIcon
            name="grid-outline"
            label="Grid view"
            onPress={() => router.push({ pathname: '/grid', params: { format: filter } })}
          />
          <HeaderIcon
            name="cloud-upload-outline"
            label="Backup and settings"
            onPress={() => router.push('/settings')}
          />
          <HeaderIcon name="add" label="Add release" onPress={() => router.push('/add')} />
        </View>
      </View>

      <FormatPillToggle options={FILTER_OPTIONS} value={filter} onChange={setFilter} />

      {showSearch && (
        <View style={styles.searchPanel}>
          <View style={styles.searchField}>
            <Ionicons name="search" size={16} color={colors.textFaint} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Title, artist, catalog no., year"
              placeholderTextColor={colors.textFaint}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              clearButtonMode="while-editing"
              autoFocus
            />
            {search.length > 0 && (
              <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={16} color={colors.textFaint} />
              </Pressable>
            )}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sortRow}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.sortLabel}>Sort</Text>
            {SORT_OPTIONS.map((option) => {
              const selected = option.value === sort;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setSort(option.value)}
                  style={[styles.sortChip, selected && styles.sortChipSelected]}
                >
                  <Text style={[styles.sortChipText, selected && styles.sortChipTextSelected]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      {!loaded ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.text} />
        </View>
      ) : releases.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="disc-outline" size={44} color={colors.textFaint} />
          <Text style={styles.emptyTitle}>{isFiltered ? 'Nothing here' : 'Your crate is empty'}</Text>
          <Text style={styles.emptyText}>
            {isFiltered
              ? 'No releases match this filter or search.'
              : 'Add your first record or CD to start your collection.'}
          </Text>
          {!isFiltered && (
            <Pressable
              onPress={() => router.push('/add')}
              style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
            >
              <Ionicons name="add" size={18} color={colors.onAccent} />
              <Text style={styles.addButtonText}>Add release</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <CoverSwipeDeck
          key={`${filter}|${sort}|${debouncedSearch}`}
          releases={releases}
          onOpen={openRelease}
          focusId={deckFocus}
          onFocusHandled={clearDeckFocus}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  brand: {
    ...type.display,
  },
  subtitle: {
    fontSize: 12,
    color: colors.textFaint,
    marginTop: 1,
  },
  headerIcons: {
    flexDirection: 'row',
    gap: 2,
  },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconActive: {
    backgroundColor: colors.surface,
  },
  searchPanel: {
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: 20,
    paddingHorizontal: spacing.md,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: colors.text,
    paddingVertical: 0,
  },
  sortRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 20,
  },
  sortLabel: {
    ...type.label,
    marginRight: spacing.xs,
  },
  sortChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sortChipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  sortChipText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  sortChipTextSelected: {
    color: colors.onAccent,
    fontWeight: '600',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
    marginTop: spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
  },
  addButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xl,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  addButtonText: {
    color: colors.onAccent,
    fontWeight: '600',
    fontSize: 15,
  },
  pressed: {
    opacity: 0.7,
  },
});
