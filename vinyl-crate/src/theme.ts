import type { Format } from './types';

export const colors = {
  background: '#FFFFFF',
  surface: '#F6F6F4',
  surfaceStrong: '#EDEDEA',
  border: '#E4E4E1',
  text: '#111111',
  textMuted: '#6B6B68',
  textFaint: '#A3A3A0',
  accent: '#111111',
  onAccent: '#FFFFFF',
  danger: '#C2341B',
  overlay: 'rgba(255,255,255,0.86)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  pill: 999,
};

export const type = {
  display: { fontSize: 26, fontWeight: '700' as const, letterSpacing: -0.4, color: colors.text },
  title: { fontSize: 20, fontWeight: '600' as const, letterSpacing: -0.2, color: colors.text },
  body: { fontSize: 15, color: colors.text },
  muted: { fontSize: 15, color: colors.textMuted },
  label: {
    fontSize: 11,
    fontWeight: '600' as const,
    letterSpacing: 1.2,
    textTransform: 'uppercase' as const,
    color: colors.textMuted,
  },
};

export function formatLabel(format: Format): string {
  return format === 'vinyl' ? 'VINYL' : 'CD';
}
