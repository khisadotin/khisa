import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, spacing } from '../theme';
import type { Format, FormatFilter } from '../types';

export interface PillOption<T extends string> {
  value: T;
  label: string;
}

export const FILTER_OPTIONS: PillOption<FormatFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'vinyl', label: 'Vinyl' },
  { value: 'cd', label: 'CD' },
];

export const FORMAT_OPTIONS: PillOption<Format>[] = [
  { value: 'vinyl', label: 'Vinyl' },
  { value: 'cd', label: 'CD' },
];

interface Props<T extends string> {
  options: PillOption<T>[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
}

/** Segmented pill toggle: `All | Vinyl | CD` on Home, `Vinyl | CD` in the form. */
export default function FormatPillToggle<T extends string>({
  options,
  value,
  onChange,
  style,
  disabled,
}: Props<T>) {
  return (
    <View style={[styles.track, style]} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            style={({ pressed }) => [
              styles.pill,
              selected && styles.pillSelected,
              pressed && !selected && styles.pillPressed,
            ]}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 3,
  },
  pill: {
    minWidth: 72,
    paddingVertical: 7,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
  },
  pillSelected: {
    backgroundColor: colors.accent,
  },
  pillPressed: {
    backgroundColor: colors.surfaceStrong,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.textMuted,
  },
  labelSelected: {
    color: colors.onAccent,
    fontWeight: '600',
  },
});
