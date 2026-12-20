import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#F7F7F8",
        ink: "#111315",
        muted: "#5C6370",
        brand: {
          DEFAULT: "#FFDD2D",
          hover: "#F2CF1D",
        },
        paid: {
          DEFAULT: "#10B981",
          tint: "#ECFDF5",
        },
        held: {
          DEFAULT: "#F59E0B",
          tint: "#FFFBEB",
        },
        danger: {
          DEFAULT: "#EF4444",
          tint: "#FEF2F2",
        },
      },
      fontFamily: {
        sans: ["var(--font-ibm-plex-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-ibm-plex-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
