import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, usePreventRemove } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getCatalogStats } from '../src/db/client';
import {
  clearCachedBackups,
  exportBackup,
  openBackup,
  pickBackupFile,
  restoreBackup,
  type OpenedBackup,
} from '../src/storage/backup';
import { formatBytes } from '../src/storage/media';
import { colors, radius, spacing, type } from '../src/theme';
import type { BackupProgress, CatalogStats, RestoreMode } from '../src/types';

type Job = 'export' | 'restore' | null;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Resolves with the restore mode the user picked, or null if they cancelled. */
function askRestoreMode(backup: OpenedBackup): Promise<RestoreMode | null> {
  return new Promise((resolve) => {
    Alert.alert(
      'Restore backup',
      `${backup.fileName}\nCreated ${formatDate(backup.exportedAt)}\n\n${backup.releaseCount} releases · ${backup.photoCount} extra photos\n\nMerge adds releases you don’t have yet (matching IDs are skipped). Replace All deletes your current collection first.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        { text: 'Merge', onPress: () => resolve('merge') },
        { text: 'Replace All', style: 'destructive', onPress: () => resolve('replace') },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

function confirmReplace(stats: CatalogStats | null): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Replace your whole collection?',
      `This permanently deletes ${stats?.totalReleases ?? 'all'} releases and their photos on this phone, then restores the backup. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Replace All', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const [stats, setStats] = useState<CatalogStats | null>(null);
  const [job, setJob] = useState<Job>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const busy = job !== null;

  // Block back navigation while a backup or restore is running.
  usePreventRemove(busy, () => {
    Alert.alert('Please wait', 'Leaving now could interrupt the backup. It will finish shortly.');
  });

  const refreshStats = useCallback(async () => {
    try {
      setStats(await getCatalogStats());
    } catch (error) {
      console.warn('Could not load stats', error);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshStats();
    }, [refreshStats]),
  );

  const handleExport = useCallback(async () => {
    if (busy) return;
    setJob('export');
    setProgress(null);
    try {
      clearCachedBackups();
      const result = await exportBackup(setProgress);
      if (!result.shared) {
        Alert.alert(
          'Backup created',
          `Sharing isn’t available on this device. The backup was saved to:\n${result.uri}`,
        );
      }
    } catch (error) {
      Alert.alert('Backup failed', message(error));
    } finally {
      setJob(null);
      setProgress(null);
    }
  }, [busy]);

  const handleRestore = useCallback(async () => {
    if (busy) return;
    try {
      const picked = await pickBackupFile();
      if (!picked) return;

      setJob('restore');
      setProgress(null);
      const backup = await openBackup(picked, setProgress);
      setProgress(null);

      const mode = await askRestoreMode(backup);
      if (!mode) return;
      if (mode === 'replace' && !(await confirmReplace(stats))) return;

      const summary = await restoreBackup(backup, mode, setProgress);
      await refreshStats();

      const lines = [
        `Imported releases: ${summary.importedReleases}`,
        `Imported photos: ${summary.importedPhotos}`,
        `Skipped duplicates: ${summary.skippedDuplicates}`,
      ];
      if (summary.missingFiles > 0) lines.push(`Missing image files: ${summary.missingFiles}`);
      Alert.alert('Restore complete', lines.join('\n'));
    } catch (error) {
      Alert.alert('Restore failed', `${message(error)}\n\nYour existing collection was not changed.`);
    } finally {
      setJob(null);
      setProgress(null);
    }
  }, [busy, stats, refreshStats]);

  const percent =
    progress && progress.total > 0 ? Math.min(1, Math.max(0, progress.current / progress.total)) : null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}
    >
      <Stack.Screen options={{ gestureEnabled: !busy, headerBackVisible: !busy }} />

      <Text style={styles.sectionLabel}>Collection</Text>
      <View style={styles.statsGrid}>
        <StatCard label="Vinyl" value={stats ? String(stats.totalVinyl) : '–'} />
        <StatCard label="CDs" value={stats ? String(stats.totalCd) : '–'} />
        <StatCard label="Extra photos" value={stats ? String(stats.totalPhotos) : '–'} />
        <StatCard label="Photo storage" value={stats ? formatBytes(stats.mediaBytes) : '–'} />
      </View>

      <Text style={styles.sectionLabel}>Backup</Text>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Export backup</Text>
        <Text style={styles.cardText}>
          Creates one .zip with your catalog and every photo. Save it to Files, Google Drive, a
          computer, or AirDrop it to another phone.
        </Text>
        <Pressable
          onPress={handleExport}
          disabled={busy}
          style={({ pressed }) => [styles.primaryButton, (busy || pressed) && styles.dimmed]}
        >
          {job === 'export' ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <>
              <Ionicons name="share-outline" size={18} color={colors.onAccent} />
              <Text style={styles.primaryText}>Export Backup</Text>
            </>
          )}
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Restore backup</Text>
        <Text style={styles.cardText}>
          Pick a backup .zip. You can Merge it with your current collection or Replace All.
        </Text>
        <Pressable
          onPress={handleRestore}
          disabled={busy}
          style={({ pressed }) => [styles.secondaryButton, (busy || pressed) && styles.dimmed]}
        >
          {job === 'restore' ? (
            <ActivityIndicator color={colors.text} />
          ) : (
            <>
              <Ionicons name="download-outline" size={18} color={colors.text} />
              <Text style={styles.secondaryText}>Restore Backup</Text>
            </>
          )}
        </Pressable>
      </View>

      {busy && (
        <View style={styles.progressCard}>
          <Text style={styles.progressLabel}>
            {progress?.label ?? (job === 'export' ? 'Preparing backup…' : 'Waiting…')}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                percent === null ? styles.progressIndeterminate : { width: `${percent * 100}%` },
              ]}
            />
          </View>
          <Text style={styles.progressHint}>Keep the app open until this finishes.</Text>
        </View>
      )}

      <Text style={styles.footnote}>
        Everything is stored only on this phone. Photos live in the app’s private storage and are
        referenced by relative paths, so a backup restores cleanly on any iPhone or Android device.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 20,
  },
  sectionLabel: {
    ...type.label,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  statCard: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  statValue: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    marginTop: 2,
    fontSize: 13,
    color: colors.textMuted,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  cardText: {
    marginTop: spacing.xs,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  primaryButton: {
    marginTop: spacing.lg,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  primaryText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    marginTop: spacing.lg,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.text,
  },
  secondaryText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  dimmed: {
    opacity: 0.5,
  },
  progressCard: {
    marginTop: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  progressLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.text,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceStrong,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  progressIndeterminate: {
    width: '30%',
    opacity: 0.5,
  },
  progressHint: {
    fontSize: 12,
    color: colors.textFaint,
  },
  footnote: {
    marginTop: spacing.xl,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textFaint,
  },
});
