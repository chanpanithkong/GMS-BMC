import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "Noto Sans Khmer", "Khmer OS Battambang", "Leelawadee UI", "system-ui", "sans-serif"],
        khmer: ["Noto Sans Khmer", "Khmer OS Battambang", "Leelawadee UI", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
