import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { resolveMediaUri } from '../storage/media';
import { colors, radius, spacing } from '../theme';
import { MAX_MORE_PHOTOS, type ReleasePhoto } from '../types';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;

interface ZoomableProps {
  uri: string;
  recyclingKey: string;
  size: number;
  active: boolean;
  onZoomChange: (zoomed: boolean) => void;
}

/** One gallery page: pinch to zoom, drag while zoomed, double-tap to toggle zoom. */
const ZoomablePhoto = memo(function ZoomablePhoto({
  uri,
  recyclingKey,
  size,
  active,
  onZoomChange,
}: ZoomableProps) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const [zoomed, setZoomed] = useState(false);

  const reportZoom = useCallback(
    (next: boolean) => {
      setZoomed(next);
      onZoomChange(next);
    },
    [onZoomChange],
  );

  // Reset when the page scrolls out of view.
  useEffect(() => {
    if (!active) {
      scale.value = 1;
      savedScale.value = 1;
      translateX.value = 0;
      translateY.value = 0;
      savedX.value = 0;
      savedY.value = 0;
      setZoomed(false);
    }
  }, [active, scale, savedScale, translateX, translateY, savedX, savedY]);

  const pinch = usePinchGesture({
    onUpdate: (event) => {
      'worklet';
      const next = savedScale.value * event.scale;
      scale.value = Math.min(Math.max(next, MIN_SCALE * 0.9), MAX_SCALE);
    },
    onDeactivate: () => {
      'worklet';
      if (scale.value <= 1.05) {
        scale.value = withTiming(1);
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedScale.value = 1;
        savedX.value = 0;
        savedY.value = 0;
        scheduleOnRN(reportZoom, false);
      } else {
        savedScale.value = scale.value;
        const limit = (size * scale.value - size) / 2;
        const clampedX = Math.min(Math.max(translateX.value, -limit), limit);
        const clampedY = Math.min(Math.max(translateY.value, -limit), limit);
        translateX.value = withTiming(clampedX);
        translateY.value = withTiming(clampedY);
        savedX.value = clampedX;
        savedY.value = clampedY;
        scheduleOnRN(reportZoom, true);
      }
    },
  });

  const pan = usePanGesture({
    enabled: zoomed,
    maxPointers: 2,
    onUpdate: (event) => {
      'worklet';
      const limit = (size * scale.value - size) / 2;
      translateX.value = Math.min(Math.max(savedX.value + event.translationX, -limit), limit);
      translateY.value = Math.min(Math.max(savedY.value + event.translationY, -limit), limit);
    },
    onDeactivate: () => {
      'worklet';
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      'worklet';
      if (scale.value > 1) {
        scale.value = withTiming(1);
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
        savedScale.value = 1;
        savedX.value = 0;
        savedY.value = 0;
        scheduleOnRN(reportZoom, false);
      } else {
        scale.value = withTiming(DOUBLE_TAP_SCALE);
        savedScale.value = DOUBLE_TAP_SCALE;
        scheduleOnRN(reportZoom, true);
      }
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <View style={[styles.photoFrame, { width: size, height: size }]}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[{ width: size, height: size }, animatedStyle]}>
          <Image
            source={{ uri }}
            recyclingKey={recyclingKey}
            style={{ width: size, height: size }}
            contentFit="contain"
            transition={100}
            cachePolicy="memory-disk"
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

interface Props {
  photos: ReleasePhoto[];
  busy?: boolean;
  onAdd: () => void;
  onDelete: (photo: ReleasePhoto) => void;
  onMove: (photo: ReleasePhoto, direction: -1 | 1) => void;
}

/** Swipeable gallery of up to 10 extra photos with index, dots, zoom, reorder and delete. */
export default function MoreGallery({ photos, busy, onAdd, onDelete, onMove }: Props) {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<ReleasePhoto>>(null);
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const remaining = MAX_MORE_PHOTOS - photos.length;
  const current = photos[index];

  useEffect(() => {
    if (index > photos.length - 1) setIndex(Math.max(0, photos.length - 1));
  }, [photos.length, index]);

  const goTo = useCallback(
    (target: number) => {
      if (target < 0 || target >= photos.length) return;
      listRef.current?.scrollToIndex({ index: target, animated: true });
      setIndex(target);
    },
    [photos.length],
  );

  const handleMove = useCallback(
    (direction: -1 | 1) => {
      if (!current) return;
      onMove(current, direction);
      const target = index + direction;
      // Keep the moved photo on screen once the list re-renders in the new order.
      requestAnimationFrame(() => goTo(target));
    },
    [current, index, onMove, goTo],
  );

  const renderItem = useCallback<ListRenderItem<ReleasePhoto>>(
    ({ item, index: itemIndex }) => {
      const uri = resolveMediaUri(item.file_path);
      return (
        <View style={[styles.page, { width }]}>
          {uri && (
            <ZoomablePhoto
              uri={uri}
              recyclingKey={item.id}
              size={width}
              active={itemIndex === index}
              onZoomChange={setZoomed}
            />
          )}
        </View>
      );
    },
    [width, index],
  );

  const onMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(event.nativeEvent.contentOffset.x / width);
      setIndex(Math.min(Math.max(next, 0), Math.max(photos.length - 1, 0)));
      setZoomed(false);
    },
    [width, photos.length],
  );

  if (photos.length === 0) {
    return (
      <View style={styles.empty}>
        <Ionicons name="images-outline" size={40} color={colors.textFaint} />
        <Text style={styles.emptyTitle}>No extra photos yet</Text>
        <Text style={styles.emptyText}>
          Add up to {MAX_MORE_PHOTOS} photos: back cover, labels, inserts, matrix runout.
        </Text>
        <Pressable
          onPress={onAdd}
          disabled={busy}
          style={({ pressed }) => [styles.primaryButton, (pressed || busy) && styles.pressed]}
        >
          {busy ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <>
              <Ionicons name="add" size={18} color={colors.onAccent} />
              <Text style={styles.primaryText}>Add photos</Text>
            </>
          )}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        ref={listRef}
        data={photos}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        extraData={index}
        horizontal
        pagingEnabled
        snapToAlignment="center"
        decelerationRate="fast"
        scrollEnabled={!zoomed}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onMomentumScrollEnd}
        getItemLayout={(_, itemIndex) => ({ length: width, offset: width * itemIndex, index: itemIndex })}
        initialNumToRender={2}
        windowSize={3}
        onScrollToIndexFailed={({ index: failed }) => {
          listRef.current?.scrollToOffset({ offset: failed * width, animated: false });
        }}
      />

      <View style={styles.indicatorRow}>
        <Text style={styles.indexText}>
          {index + 1} / {photos.length}
        </Text>
        <View style={styles.dots}>
          {photos.map((photo, dotIndex) => (
            <Pressable
              key={photo.id}
              hitSlop={6}
              onPress={() => goTo(dotIndex)}
              accessibilityLabel={`Photo ${dotIndex + 1}`}
            >
              <View style={[styles.dot, dotIndex === index && styles.dotActive]} />
            </Pressable>
          ))}
        </View>
        <Text style={styles.hint}>Pinch or double-tap to zoom</Text>
      </View>

      <View style={styles.toolbar}>
        <ToolButton
          icon="chevron-back"
          label="Move left"
          disabled={busy || index === 0}
          onPress={() => handleMove(-1)}
        />
        <ToolButton
          icon="trash-outline"
          label="Delete"
          danger
          disabled={busy || !current}
          onPress={() => current && onDelete(current)}
        />
        <ToolButton
          icon="chevron-forward"
          label="Move right"
          disabled={busy || index >= photos.length - 1}
          onPress={() => handleMove(1)}
        />
        <Pressable
          onPress={onAdd}
          disabled={busy || remaining <= 0}
          style={({ pressed }) => [
            styles.addButton,
            (busy || remaining <= 0) && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          {busy ? (
            <ActivityIndicator color={colors.onAccent} size="small" />
          ) : (
            <Text style={styles.primaryText}>
              {remaining > 0 ? `Add (${remaining} left)` : 'Full (10/10)'}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function ToolButton({
  icon,
  label,
  onPress,
  disabled,
  danger,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityRole="button"
      style={({ pressed }) => [styles.toolButton, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={danger ? colors.danger : colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingBottom: spacing.xl,
  },
  page: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoFrame: {
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  indicatorRow: {
    alignItems: 'center',
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  indexText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  dots: {
    flexDirection: 'row',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.border,
  },
  dotActive: {
    backgroundColor: colors.text,
  },
  hint: {
    fontSize: 11,
    color: colors.textFaint,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  toolButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButton: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
    paddingHorizontal: spacing.xxl,
    paddingVertical: 64,
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 17,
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
  primaryButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xl,
    height: 44,
    minWidth: 160,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  primaryText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.35,
  },
});
