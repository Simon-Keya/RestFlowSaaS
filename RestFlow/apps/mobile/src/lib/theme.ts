/**
 * RestFlow mobile — design tokens
 * Aligned with Restaurant Management System Blueprint §14.1
 * and apps/web/tailwind.config.ts (navy + orange primary).
 * Logic unchanged: components already read colors.* from this file.
 */
export const colors = {
  /** Blueprint orange #EA580C */
  primary: '#EA580C',
  primaryDark: '#C2410C',
  primaryLight: '#FFF4ED',

  success: '#16A34A',
  warning: '#D97706',
  danger: '#DC2626',
  info: '#2563EB',
  makeline: '#7C3AED',

  background: '#F4F6F9',
  surface: '#FFFFFF',
  navy: '#0B1B33',
  navyMuted: '#13253F',

  textPrimary: '#0F172A',
  textSecondary: '#64748B',
  text: '#0F172A',
  textOnNavy: '#E2E8F0',
  textOnPrimary: '#FFFFFF',

  border: '#E2E8F0',
  borderStrong: '#CBD5E1',
} as const;

export type ColorName = keyof typeof colors;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const radii = {
  sm: 4,
  md: 8,
  lg: 12,
  full: 9999,
} as const;
