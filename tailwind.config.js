/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./App.{js,jsx,ts,tsx}",
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        green: {
          50: "#EAF9EF",
          100: "#D4F0DD",
          200: "#A8E2BA",
          300: "#6DD08A",
          400: "#34BF5C",
          500: "#07B33B",
          600: "#069E34",
          700: "#05882C",
          800: "#047224",
          900: "#0B5D2A",
        },
        primary: {
          50: "#EAF9EF",
          100: "#D4F0DD",
          200: "#A8E2BA",
          300: "#6DD08A",
          400: "#34BF5C",
          500: "#07B33B",
          600: "#069E34",
          700: "#05882C",
          800: "#047224",
          900: "#0B5D2A",
        },
        accent: {
          50: "#FFF8E1",
          100: "#FFECB3",
          200: "#FFE082",
          300: "#FFD54F",
          400: "#FFCA28",
          500: "#FFC107",
          600: "#FFB300",
          700: "#FFA000",
          800: "#FF8F00",
          900: "#FF6F00",
        },
        dark: {
          DEFAULT: "#1A1A2E",
          100: "#16213E",
          200: "#0F3460",
        },
      },
      fontFamily: {
        sans: ["System"],
      },
    },
  },
  plugins: [],
};
