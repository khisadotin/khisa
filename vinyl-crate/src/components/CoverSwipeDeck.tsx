import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItem,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { resolveMediaUri } from '../storage/media';
import { colors, formatLabel, radius, spacing, type } from '../theme';
import type { Release } from '../types';

const SIDE_INSET = 20;

interface Props {
  releases: Release[];
  onOpen: (release: Release) => void;
  /** When set, the deck jumps to this release (e.g. after picking it in the grid). */
  focusId?: string | null;
  onFocusHandled?: () => void;
}

interface SlideProps {
  release: Release;
  width: number;
  onOpen: (release: Release) => void;
}

const CoverSlide = memo(function CoverSlide({ release, width, onOpen }: SlideProps) {
  const coverSize = width - SIDE_INSET * 2;
  const uri = resolveMediaUri(release.cover_path ?? release.thumb_path);

  return (
    <View style={[styles.slide, { width }]}>
      <Pressable
        onPress={() => onOpen(release)}
        accessibilityRole="imagebutton"
        accessibilityLabel={`${release.title} by ${release.artist}. Open details`}
        style={({ pressed }) => [{ opacity: pressed ? 0.92 : 1 }]}
      >
        {uri ? (
          <Image
            source={{ uri }}
            recyclingKey={release.id}
            style={[styles.cover, { width: coverSize, height: coverSize }]}
            contentFit="cover"
            transition={120}
            cachePolicy="memory-disk"
          />
        ) : (
          <View style={[styles.cover, styles.placeholder, { width: coverSize, height: coverSize }]}>
            <Ionicons
              name={release.format === 'vinyl' ? 'disc-outline' : 'albums-outline'}
              size={56}
              color={colors.textFaint}
            />
          </View>
        )}
      </Pressable>

      <View style={[styles.caption, { width: coverSize }]}>
        <Text style={styles.title} numberOfLines={2}>
          {release.title}
        </Text>
        <Text style={styles.artist} numberOfLines={1}>
          {release.artist}
        </Text>
        <View style={styles.metaRow}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{formatLabel(release.format)}</Text>
          </View>
          {release.year !== null && <Text style={styles.year}>{release.year}</Text>}
          <View style={styles.spacer} />
          <Pressable
            onPress={() => onOpen(release)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Open release details"
            style={({ pressed }) => [styles.detailsButton, pressed && styles.detailsPressed]}
          >
            <Text style={styles.detailsText}>Details</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.text} />
          </Pressable>
        </View>
      </View>
    </View>
  );
});

/** Full-width, paged, horizontally swipeable deck of front covers. */
export default function CoverSwipeDeck({ releases, onOpen, focusId, onFocusHandled }: Props) {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<Release>>(null);
  const [index, setIndex] = useState(0);

  // Keep the indicator in range when the list shrinks (filter change, delete).
  useEffect(() => {
    if (index > releases.length - 1) setIndex(Math.max(0, releases.length - 1));
  }, [releases.length, index]);

  useEffect(() => {
    if (!focusId) return;
    const target = releases.findIndex((release) => release.id === focusId);
    if (target >= 0) {
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({ index: target, animated: false });
        setIndex(target);
      });
    }
    onFocusHandled?.();
  }, [focusId, releases, onFocusHandled]);

  const renderItem = useCallback<ListRenderItem<Release>>(
    ({ item }) => <CoverSlide release={item} width={width} onOpen={onOpen} />,
    [width, onOpen],
  );

  const getItemLayout = useCallback(
    (_: ArrayLike<Release> | null | undefined, itemIndex: number) => ({
      length: width,
      offset: width * itemIndex,
      index: itemIndex,
    }),
    [width],
  );

  const onMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(event.nativeEvent.contentOffset.x / width);
      setIndex(Math.min(Math.max(next, 0), Math.max(releases.length - 1, 0)));
    },
    [width, releases.length],
  );

  return (
    <View style={styles.container}>
      <FlatList
        ref={listRef}
        data={releases}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        horizontal
        pagingEnabled
        snapToAlignment="center"
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        getItemLayout={getItemLayout}
        onMomentumScrollEnd={onMomentumScrollEnd}
        initialNumToRender={2}
        maxToRenderPerBatch={3}
        windowSize={5}
        removeClippedSubviews
        onScrollToIndexFailed={({ index: failed }) => {
          listRef.current?.scrollToOffset({ offset: failed * width, animated: false });
        }}
      />
      {releases.length > 0 && (
        <Text style={styles.counter}>
          {index + 1} / {releases.length}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
  },
  slide: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: {
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    paddingTop: spacing.lg,
  },
  title: {
    ...type.title,
  },
  artist: {
    ...type.muted,
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  badge: {
    borderWidth: 1,
    borderColor: colors.text,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: colors.text,
  },
  year: {
    fontSize: 13,
    color: colors.textMuted,
  },
  spacer: {
    flex: 1,
  },
  detailsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  detailsPressed: {
    backgroundColor: colors.surface,
  },
  detailsText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.text,
  },
  counter: {
    textAlign: 'center',
    fontSize: 12,
    color: colors.textFaint,
    paddingBottom: spacing.lg,
    fontVariant: ['tabular-nums'],
  },
});
