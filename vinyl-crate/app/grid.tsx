import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItem,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import FormatPillToggle, { FILTER_OPTIONS } from '../src/components/FormatPillToggle';
import { listReleases } from '../src/db/client';
import { resolveMediaUri } from '../src/storage/media';
import { colors, formatLabel, radius, spacing } from '../src/theme';
import type { FormatFilter, Release } from '../src/types';

const COLUMNS = 3;
const GAP = 10;
const SIDE = 16;

function isFilter(value: unknown): value is FormatFilter {
  return value === 'all' || value === 'vinyl' || value === 'cd';
}

const Tile = memo(function Tile({
  release,
  size,
  onJump,
  onOpen,
}: {
  release: Release;
  size: number;
  onJump: (release: Release) => void;
  onOpen: (release: Release) => void;
}) {
  const uri = resolveMediaUri(release.thumb_path ?? release.cover_path);
  return (
    <Pressable
      onPress={() => onJump(release)}
      onLongPress={() => onOpen(release)}
      delayLongPress={300}
      accessibilityLabel={`${release.title} by ${release.artist}`}
      accessibilityHint="Tap to jump to it in the deck, long press for details"
      style={({ pressed }) => [{ width: size, opacity: pressed ? 0.8 : 1 }]}
    >
      {uri ? (
        <Image
          source={{ uri }}
          recyclingKey={release.id}
          style={[styles.thumb, { width: size, height: size }]}
          contentFit="cover"
          transition={80}
          cachePolicy="memory-disk"
        />
      ) : (
        <View style={[styles.thumb, styles.placeholder, { width: size, height: size }]}>
          <Ionicons
            name={release.format === 'vinyl' ? 'disc-outline' : 'albums-outline'}
            size={26}
            color={colors.textFaint}
          />
        </View>
      )}
      <Text style={styles.tileTitle} numberOfLines={1}>
        {release.title}
      </Text>
      <Text style={styles.tileArtist} numberOfLines={1}>
        {release.artist}
      </Text>
      <Text style={styles.tileMeta} numberOfLines={1}>
        {formatLabel(release.format)}
        {release.year !== null ? ` · ${release.year}` : ''}
      </Text>
    </Pressable>
  );
});

/** Crate grid: a quick-jump overview of the collection using the small thumbnails. */
export default function GridScreen() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ format?: string }>();
  const [filter, setFilter] = useState<FormatFilter>(isFilter(params.format) ? params.format : 'all');
  const [releases, setReleases] = useState<Release[]>([]);
  const [loaded, setLoaded] = useState(false);

  const tileSize = Math.floor((width - SIDE * 2 - GAP * (COLUMNS - 1)) / COLUMNS);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      listReleases({ format: filter, sort: 'artist' })
        .then((rows) => {
          if (cancelled) return;
          setReleases(rows);
          setLoaded(true);
        })
        .catch((error: unknown) => console.warn('Could not load releases', error));
      return () => {
        cancelled = true;
      };
    }, [filter]),
  );

  const jumpTo = useCallback(
    (release: Release) => {
      router.dismissTo({ pathname: '/', params: { format: filter, focus: release.id } });
    },
    [filter],
  );

  const openDetail = useCallback((release: Release) => {
    router.push({ pathname: '/release/[id]', params: { id: release.id } });
  }, []);

  const renderItem = useCallback<ListRenderItem<Release>>(
    ({ item }) => <Tile release={item} size={tileSize} onJump={jumpTo} onOpen={openDetail} />,
    [tileSize, jumpTo, openDetail],
  );

  return (
    <View style={styles.screen}>
      <FormatPillToggle
        options={FILTER_OPTIONS}
        value={filter}
        onChange={setFilter}
        style={styles.toggle}
      />
      {!loaded ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.text} />
        </View>
      ) : releases.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>No releases in this crate yet.</Text>
        </View>
      ) : (
        <FlatList
          data={releases}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          numColumns={COLUMNS}
          columnWrapperStyle={styles.row}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
          initialNumToRender={18}
          windowSize={7}
          removeClippedSubviews
          ListFooterComponent={
            <Text style={styles.footer}>Tap to jump to the deck · long press for details</Text>
          }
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
  toggle: {
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  content: {
    paddingHorizontal: SIDE,
  },
  row: {
    gap: GAP,
    marginBottom: spacing.lg,
  },
  thumb: {
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: '600',
    color: colors.text,
  },
  tileArtist: {
    fontSize: 11,
    color: colors.textMuted,
  },
  tileMeta: {
    fontSize: 10,
    color: colors.textFaint,
    letterSpacing: 0.5,
    marginTop: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 14,
    color: colors.textMuted,
  },
  footer: {
    textAlign: 'center',
    fontSize: 11,
    color: colors.textFaint,
    paddingTop: spacing.sm,
  },
});
