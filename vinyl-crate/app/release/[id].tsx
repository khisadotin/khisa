import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import FormatPillToggle, { type PillOption } from '../../src/components/FormatPillToggle';
import MoreGallery from '../../src/components/MoreGallery';
import {
  addPhotos,
  deletePhoto,
  deleteRelease,
  getReleaseWithPhotos,
  movePhoto,
} from '../../src/db/client';
import { resolveMediaUri } from '../../src/storage/media';
import { pickMorePhotos } from '../../src/storage/pickers';
import { colors, formatLabel, radius, spacing, type } from '../../src/theme';
import { MAX_MORE_PHOTOS, type ReleasePhoto, type ReleaseWithPhotos } from '../../src/types';

type Tab = 'overview' | 'more';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function DetailRow({ label, value }: { label: string; value: string | number | null }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, value === null && styles.detailEmpty]}>
        {value === null || value === '' ? '—' : String(value)}
      </Text>
    </View>
  );
}

export default function ReleaseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [release, setRelease] = useState<ReleaseWithPhotos | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const row = await getReleaseWithPhotos(id);
    setRelease(row);
    setLoaded(true);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load().catch((error: unknown) => Alert.alert('Could not load release', message(error)));
    }, [load]),
  );

  const setPhotos = useCallback((photos: ReleasePhoto[]) => {
    setRelease((current) => (current ? { ...current, photos } : current));
  }, []);

  const handleAddPhotos = useCallback(async () => {
    if (!release || busy) return;
    const remaining = MAX_MORE_PHOTOS - release.photos.length;
    if (remaining <= 0) {
      Alert.alert('Gallery full', `A release can hold ${MAX_MORE_PHOTOS} extra photos.`);
      return;
    }
    try {
      const picked = await pickMorePhotos(remaining);
      if (picked.length === 0) return;
      setBusy(true);
      setPhotos(await addPhotos(release.id, picked));
    } catch (error) {
      Alert.alert('Could not add photos', message(error));
    } finally {
      setBusy(false);
    }
  }, [release, busy, setPhotos]);

  const handleDeletePhoto = useCallback(
    (photo: ReleasePhoto) => {
      Alert.alert('Delete this photo?', 'It will be removed from your phone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              setPhotos(await deletePhoto(photo.id));
            } catch (error) {
              Alert.alert('Could not delete photo', message(error));
            } finally {
              setBusy(false);
            }
          },
        },
      ]);
    },
    [setPhotos],
  );

  const handleMovePhoto = useCallback(
    async (photo: ReleasePhoto, direction: -1 | 1) => {
      if (!release) return;
      setBusy(true);
      try {
        setPhotos(await movePhoto(release.id, photo.id, direction));
      } catch (error) {
        Alert.alert('Could not reorder', message(error));
      } finally {
        setBusy(false);
      }
    },
    [release, setPhotos],
  );

  const handleDelete = useCallback(() => {
    if (!release) return;
    Alert.alert(
      'Delete release?',
      `“${release.title}” by ${release.artist} and all ${release.photos.length} extra photos will be removed from this phone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteRelease(release.id);
              router.back();
            } catch (error) {
              Alert.alert('Could not delete', message(error));
            }
          },
        },
      ],
    );
  }, [release]);

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  if (!release) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: '' }} />
        <Text style={styles.missing}>This release is no longer in your collection.</Text>
      </View>
    );
  }

  const tabs: PillOption<Tab>[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'more', label: `More (${release.photos.length}/${MAX_MORE_PHOTOS})` },
  ];
  const coverSize = width - 40;
  const coverUri = resolveMediaUri(release.cover_path ?? release.thumb_path);

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: '' }} />
      <FormatPillToggle options={tabs} value={tab} onChange={setTab} style={styles.tabs} />

      {tab === 'overview' ? (
        <ScrollView
          contentContainerStyle={[styles.overview, { paddingBottom: insets.bottom + spacing.xxl }]}
        >
          {coverUri ? (
            <Image
              source={{ uri: coverUri }}
              recyclingKey={release.id}
              style={[styles.cover, { width: coverSize, height: coverSize }]}
              contentFit="cover"
              transition={120}
            />
          ) : (
            <View style={[styles.cover, styles.placeholder, { width: coverSize, height: coverSize }]}>
              <Ionicons name="disc-outline" size={56} color={colors.textFaint} />
            </View>
          )}

          <Text style={styles.title}>{release.title}</Text>
          <Text style={styles.artist}>{release.artist}</Text>

          <View style={styles.details}>
            <DetailRow label="Format" value={formatLabel(release.format)} />
            <DetailRow label="Year" value={release.year} />
            <DetailRow label="Catalog No." value={release.catalog_no} />
            <DetailRow label="Edition" value={release.edition} />
            <DetailRow label="Condition" value={release.condition} />
          </View>

          <Text style={styles.sectionLabel}>Notes</Text>
          <Text style={[styles.notes, !release.notes && styles.detailEmpty]}>
            {release.notes ?? 'No notes yet.'}
          </Text>

          <View style={styles.actions}>
            <Pressable
              onPress={() => router.push({ pathname: '/add', params: { id: release.id } })}
              style={({ pressed }) => [styles.editButton, pressed && styles.pressed]}
            >
              <Ionicons name="create-outline" size={18} color={colors.onAccent} />
              <Text style={styles.editText}>Edit</Text>
            </Pressable>
            <Pressable
              onPress={handleDelete}
              style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
            >
              <Ionicons name="trash-outline" size={18} color={colors.danger} />
              <Text style={styles.deleteText}>Delete</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + spacing.lg }}>
          <MoreGallery
            photos={release.photos}
            busy={busy}
            onAdd={handleAddPhotos}
            onDelete={handleDeletePhoto}
            onMove={handleMovePhoto}
          />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
    backgroundColor: colors.background,
  },
  missing: {
    ...type.muted,
    textAlign: 'center',
  },
  tabs: {
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  overview: {
    paddingHorizontal: 20,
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
  title: {
    ...type.display,
    marginTop: spacing.xl,
  },
  artist: {
    ...type.muted,
    fontSize: 17,
    marginTop: 2,
  },
  details: {
    marginTop: spacing.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: spacing.lg,
  },
  detailLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  detailValue: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '500',
    color: colors.text,
    textAlign: 'right',
  },
  detailEmpty: {
    color: colors.textFaint,
    fontWeight: '400',
  },
  sectionLabel: {
    ...type.label,
    marginTop: spacing.xl,
  },
  notes: {
    ...type.body,
    lineHeight: 22,
    marginTop: spacing.sm,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.xxl,
  },
  editButton: {
    flex: 1,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  editText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  deleteButton: {
    flex: 1,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  deleteText: {
    color: colors.danger,
    fontSize: 15,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
});
