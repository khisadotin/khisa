import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import FormatPillToggle, { FORMAT_OPTIONS } from '../src/components/FormatPillToggle';
import { createRelease, findDuplicateRelease, getReleaseWithPhotos, updateRelease } from '../src/db/client';
import { resolveMediaUri } from '../src/storage/media';
import { pickCoverImage, pickMorePhotos } from '../src/storage/pickers';
import { colors, formatLabel, radius, spacing, type } from '../src/theme';
import { MAX_MORE_PHOTOS, type Format, type PickedImage, type ReleaseInput } from '../src/types';

const CONDITION_PRESETS = ['Mint', 'NM', 'VG+', 'VG', 'G+', 'G', 'Sealed'];
const MAX_YEAR = new Date().getFullYear() + 1;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function confirmAsync(title: string, body: string, confirmText: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      body,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmText, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function Field({
  label,
  required,
  ...input
}: TextInputProps & { label: string; required?: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>
        {label}
        {required ? <Text style={styles.required}> *</Text> : null}
      </Text>
      <TextInput
        placeholderTextColor={colors.textFaint}
        {...input}
        style={[styles.input, input.multiline && styles.inputMultiline, input.style]}
      />
    </View>
  );
}

export default function AddEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = typeof id === 'string' && id.length > 0;
  const insets = useSafeAreaInsets();

  const [loading, setLoading] = useState(editing);
  const [format, setFormat] = useState<Format>('vinyl');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [year, setYear] = useState('');
  const [catalogNo, setCatalogNo] = useState('');
  const [edition, setEdition] = useState('');
  const [condition, setCondition] = useState('');
  const [notes, setNotes] = useState('');

  const [existingCoverUri, setExistingCoverUri] = useState<string | null>(null);
  const [newCover, setNewCover] = useState<PickedImage | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [existingPhotoCount, setExistingPhotoCount] = useState(0);
  const [newPhotos, setNewPhotos] = useState<PickedImage[]>([]);

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    getReleaseWithPhotos(id)
      .then((release) => {
        if (cancelled) return;
        if (!release) {
          Alert.alert('Not found', 'This release no longer exists.');
          router.back();
          return;
        }
        setFormat(release.format);
        setTitle(release.title);
        setArtist(release.artist);
        setYear(release.year !== null ? String(release.year) : '');
        setCatalogNo(release.catalog_no ?? '');
        setEdition(release.edition ?? '');
        setCondition(release.condition ?? '');
        setNotes(release.notes ?? '');
        setExistingCoverUri(resolveMediaUri(release.cover_path ?? release.thumb_path));
        setExistingPhotoCount(release.photos.length);
        setLoading(false);
      })
      .catch((error: unknown) => {
        Alert.alert('Could not load release', message(error));
        router.back();
      });
    return () => {
      cancelled = true;
    };
  }, [editing, id]);

  const remainingPhotos = MAX_MORE_PHOTOS - existingPhotoCount - newPhotos.length;
  const coverPreview = newCover?.uri ?? (removeCover ? null : existingCoverUri);

  const chooseCover = useCallback(async () => {
    const picked = await pickCoverImage();
    if (picked) {
      setNewCover(picked);
      setRemoveCover(false);
    }
  }, []);

  const clearCover = useCallback(() => {
    setNewCover(null);
    if (existingCoverUri) setRemoveCover(true);
  }, [existingCoverUri]);

  const choosePhotos = useCallback(async () => {
    if (remainingPhotos <= 0) {
      Alert.alert('Photo limit', `A release can hold ${MAX_MORE_PHOTOS} extra photos.`);
      return;
    }
    try {
      const picked = await pickMorePhotos(remainingPhotos);
      if (picked.length) setNewPhotos((current) => [...current, ...picked].slice(0, MAX_MORE_PHOTOS - existingPhotoCount));
    } catch (error) {
      Alert.alert('Could not open photos', message(error));
    }
  }, [remainingPhotos, existingPhotoCount]);

  const save = useCallback(async () => {
    const cleanTitle = title.trim();
    const cleanArtist = artist.trim();
    if (!cleanTitle || !cleanArtist) {
      Alert.alert('Missing details', 'Title and Artist are required.');
      return;
    }

    let parsedYear: number | null = null;
    if (year.trim()) {
      parsedYear = Number(year.trim());
      if (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > MAX_YEAR) {
        Alert.alert('Check the year', `Enter a four-digit year up to ${MAX_YEAR}.`);
        return;
      }
    }

    const input: ReleaseInput = {
      format,
      title: cleanTitle,
      artist: cleanArtist,
      year: parsedYear,
      catalog_no: catalogNo,
      edition,
      condition,
      notes,
    };

    try {
      const duplicate = await findDuplicateRelease(
        { artist: cleanArtist, title: cleanTitle, format },
        editing ? id : undefined,
      );
      if (duplicate) {
        const proceed = await confirmAsync(
          'Possible duplicate',
          `“${duplicate.title}” by ${duplicate.artist} (${formatLabel(duplicate.format)}${
            duplicate.year ? `, ${duplicate.year}` : ''
          }) is already in your collection. Save anyway?`,
          'Save anyway',
        );
        if (!proceed) return;
      }

      setSaving(true);
      if (editing) {
        await updateRelease(id, input, {
          cover: newCover,
          removeCover: removeCover && !newCover,
          newPhotos,
        });
        router.back();
      } else {
        const created = await createRelease(input, { cover: newCover, photos: newPhotos });
        router.dismissTo({ pathname: '/', params: { focus: created.id } });
      }
    } catch (error) {
      setSaving(false);
      Alert.alert('Could not save', message(error));
    }
  }, [
    title,
    artist,
    year,
    format,
    catalogNo,
    edition,
    condition,
    notes,
    editing,
    id,
    newCover,
    removeCover,
    newPhotos,
  ]);

  if (loading) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: 'Edit Release' }} />
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <Stack.Screen
        options={{
          title: editing ? 'Edit Release' : 'Add Release',
          gestureEnabled: !saving,
          headerRight: () => (
            <Pressable onPress={save} disabled={saving} hitSlop={10} accessibilityRole="button">
              <Text style={[styles.headerSave, saving && styles.disabledText]}>Save</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 48 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.sectionLabel}>Format</Text>
        <FormatPillToggle
          options={FORMAT_OPTIONS}
          value={format}
          onChange={setFormat}
          style={styles.formatToggle}
        />

        <Text style={styles.sectionLabel}>Front cover</Text>
        <View style={styles.coverRow}>
          <Pressable
            onPress={chooseCover}
            style={({ pressed }) => [styles.coverTile, pressed && styles.pressed]}
            accessibilityLabel={coverPreview ? 'Change front cover' : 'Add front cover'}
          >
            {coverPreview ? (
              <Image source={{ uri: coverPreview }} style={styles.coverImage} contentFit="cover" />
            ) : (
              <View style={styles.coverEmpty}>
                <Ionicons name="camera-outline" size={26} color={colors.textMuted} />
                <Text style={styles.coverEmptyText}>Add cover</Text>
              </View>
            )}
          </Pressable>
          <View style={styles.coverActions}>
            <Pressable onPress={chooseCover} style={styles.linkButton}>
              <Text style={styles.linkText}>{coverPreview ? 'Change cover' : 'Choose cover'}</Text>
            </Pressable>
            {coverPreview && (
              <Pressable onPress={clearCover} style={styles.linkButton}>
                <Text style={[styles.linkText, styles.dangerText]}>Remove</Text>
              </Pressable>
            )}
            <Text style={styles.helpText}>Saved as a 1200px JPEG plus a grid thumbnail.</Text>
          </View>
        </View>

        <Field label="Title" required value={title} onChangeText={setTitle} placeholder="Album title" returnKeyType="next" />
        <Field label="Artist" required value={artist} onChangeText={setArtist} placeholder="Artist or band" returnKeyType="next" />
        <View style={styles.twoColumns}>
          <View style={styles.column}>
            <Field
              label="Year"
              value={year}
              onChangeText={(text) => setYear(text.replace(/[^0-9]/g, '').slice(0, 4))}
              placeholder="1977"
              keyboardType="number-pad"
              maxLength={4}
            />
          </View>
          <View style={styles.column}>
            <Field
              label="Catalog No."
              value={catalogNo}
              onChangeText={setCatalogNo}
              placeholder="e.g. BSK 3010"
              autoCapitalize="characters"
            />
          </View>
        </View>
        <Field label="Edition" value={edition} onChangeText={setEdition} placeholder="e.g. 2019 reissue, 180g, Japan" />

        <Field label="Condition" value={condition} onChangeText={setCondition} placeholder="Media / sleeve grade" />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          keyboardShouldPersistTaps="handled"
        >
          {CONDITION_PRESETS.map((preset) => (
            <Pressable
              key={preset}
              onPress={() => setCondition(preset)}
              style={[styles.chip, condition === preset && styles.chipSelected]}
            >
              <Text style={[styles.chipText, condition === preset && styles.chipTextSelected]}>{preset}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <Field
          label="Notes"
          value={notes}
          onChangeText={setNotes}
          placeholder="Pressing details, where you bought it, memories…"
          multiline
          textAlignVertical="top"
        />

        <View style={styles.moreHeader}>
          <Text style={styles.sectionLabel}>More photos</Text>
          <Text style={styles.counter}>
            {existingPhotoCount + newPhotos.length} / {MAX_MORE_PHOTOS}
          </Text>
        </View>
        {editing && existingPhotoCount > 0 && (
          <Text style={styles.helpText}>
            {existingPhotoCount} already saved. Reorder or delete them in the release’s More tab.
          </Text>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoStrip}>
          {newPhotos.map((photo, index) => (
            <View key={`${photo.uri}-${index}`} style={styles.photoThumbWrap}>
              <Image source={{ uri: photo.uri }} style={styles.photoThumb} contentFit="cover" />
              <Pressable
                onPress={() => setNewPhotos((current) => current.filter((_, i) => i !== index))}
                style={styles.photoRemove}
                hitSlop={8}
                accessibilityLabel="Remove photo"
              >
                <Ionicons name="close" size={14} color={colors.onAccent} />
              </Pressable>
            </View>
          ))}
          {remainingPhotos > 0 && (
            <Pressable
              onPress={choosePhotos}
              style={({ pressed }) => [styles.photoAdd, pressed && styles.pressed]}
              accessibilityLabel="Add more photos"
            >
              <Ionicons name="add" size={22} color={colors.textMuted} />
              <Text style={styles.photoAddText}>{remainingPhotos} left</Text>
            </Pressable>
          )}
        </ScrollView>

        <Pressable
          onPress={save}
          disabled={saving}
          style={({ pressed }) => [styles.saveButton, (pressed || saving) && styles.pressed]}
        >
          <Text style={styles.saveText}>{editing ? 'Save changes' : 'Add to collection'}</Text>
        </Pressable>
      </ScrollView>

      {saving && (
        <View style={styles.overlay}>
          <ActivityIndicator color={colors.text} size="large" />
          <Text style={styles.overlayText}>Saving photos…</Text>
        </View>
      )}
    </KeyboardAvoidingView>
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
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: spacing.md,
  },
  headerSave: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  disabledText: {
    color: colors.textFaint,
  },
  sectionLabel: {
    ...type.label,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  formatToggle: {
    alignSelf: 'flex-start',
  },
  coverRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    alignItems: 'center',
  },
  coverTile: {
    width: 120,
    height: 120,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  coverEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  coverEmptyText: {
    fontSize: 12,
    color: colors.textMuted,
  },
  coverActions: {
    flex: 1,
    gap: spacing.xs,
  },
  linkButton: {
    paddingVertical: 4,
  },
  linkText: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.text,
  },
  dangerText: {
    color: colors.danger,
  },
  helpText: {
    fontSize: 12,
    color: colors.textFaint,
    lineHeight: 17,
  },
  field: {
    marginTop: spacing.lg,
  },
  fieldLabel: {
    ...type.label,
    marginBottom: 6,
  },
  required: {
    color: colors.danger,
  },
  input: {
    minHeight: 46,
    paddingHorizontal: spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 12 : 8,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    fontSize: 16,
    color: colors.text,
  },
  inputMultiline: {
    minHeight: 110,
  },
  twoColumns: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  column: {
    flex: 1,
  },
  chips: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  chipTextSelected: {
    color: colors.onAccent,
    fontWeight: '600',
  },
  moreHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  counter: {
    fontSize: 13,
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  photoStrip: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  photoThumbWrap: {
    width: 76,
    height: 76,
  },
  photoThumb: {
    width: 76,
    height: 76,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  photoRemove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoAdd: {
    width: 76,
    height: 76,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoAddText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  saveButton: {
    marginTop: spacing.xxl,
    height: 50,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    color: colors.onAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  overlayText: {
    fontSize: 15,
    color: colors.text,
  },
});
