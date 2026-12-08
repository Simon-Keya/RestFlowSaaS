import type { Config } from "tailwindcss";

/**
 * RestFlow Ops Console — design tokens
 *
 * Theme: Restaurant Management System Blueprint §14.1
 * - Dark navy sidebar
 * - Orange #EA580C for the single primary action / active nav
 * - Amber = warning / near-expiry; red = waste / critical; green = success
 * - Cool light content area for long inventory shifts
 *
 * Business logic is unaffected: only colour tokens and shell chrome classes change.
 */
const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        bg: "hsl(210 20% 97%)",
        surface: "hsl(0 0% 100%)",
        "surface-muted": "hsl(210 18% 95%)",
        border: {
          DEFAULT: "hsl(214 16% 88%)",
          strong: "hsl(214 16% 78%)",
        },
        ink: {
          DEFAULT: "hsl(215 28% 14%)",
          muted: "hsl(215 14% 42%)",
          faint: "hsl(215 10% 58%)",
        },
        /** Blueprint navy — sidebar / shell chrome */
        navy: {
          DEFAULT: "hsl(216 64% 12%)",
          50: "hsl(214 32% 96%)",
          100: "hsl(215 28% 90%)",
          200: "hsl(216 30% 78%)",
          300: "hsl(216 32% 55%)",
          400: "hsl(216 40% 38%)",
          500: "hsl(216 48% 28%)",
          600: "hsl(216 55% 20%)",
          700: "hsl(216 60% 16%)",
          800: "hsl(216 64% 12%)",
          900: "hsl(217 70% 8%)",
        },
        /**
         * Blueprint primary — orange #EA580C
         * Use primary-600 for main CTAs; primary-50/100 for soft active states on light surfaces.
         */
        primary: {
          50: "hsl(24 100% 97%)",
          100: "hsl(24 95% 92%)",
          200: "hsl(23 95% 82%)",
          300: "hsl(22 94% 70%)",
          400: "hsl(21 94% 58%)",
          500: "hsl(21 95% 48%)",
          600: "hsl(17 88% 40%)",
          700: "hsl(14 80% 33%)",
          800: "hsl(12 75% 26%)",
          900: "hsl(10 70% 20%)",
        },
        warning: {
          50: "hsl(38 92% 95%)",
          200: "hsl(38 92% 80%)",
          500: "hsl(38 92% 50%)",
          600: "hsl(32 85% 44%)",
          700: "hsl(26 80% 38%)",
        },
        danger: {
          50: "hsl(4 86% 96%)",
          200: "hsl(4 80% 85%)",
          500: "hsl(4 74% 52%)",
          600: "hsl(4 74% 44%)",
          700: "hsl(4 70% 36%)",
        },
        success: {
          50: "hsl(150 55% 95%)",
          200: "hsl(150 50% 82%)",
          500: "hsl(150 55% 36%)",
          600: "hsl(150 60% 28%)",
        },
        /** Blueprint: makeline / closing accent */
        makeline: {
          50: "hsl(270 60% 97%)",
          100: "hsl(269 55% 92%)",
          500: "hsl(271 76% 53%)",
          600: "hsl(271 70% 45%)",
          700: "hsl(272 65% 38%)",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        display: ["var(--font-inter-tight)", "var(--font-inter)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      borderRadius: {
        sm: "4px",
        DEFAULT: "6px",
        md: "8px",
        lg: "10px",
        xl: "14px",
      },
      boxShadow: {
        card: "0 1px 2px 0 hsl(215 25% 15% / 0.04), 0 1px 3px 0 hsl(215 25% 15% / 0.06)",
        popover: "0 4px 16px -4px hsl(215 25% 15% / 0.16), 0 2px 6px -2px hsl(215 25% 15% / 0.08)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "slide-up": {
          from: { opacity: "0", transform: "translateY(4px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        "fade-in": "fade-in 150ms ease-out",
        "slide-up": "slide-up 180ms ease-out",
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [],
};

export default config;
