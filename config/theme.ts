// app/config/theme.ts
export interface Theme {
  background: string;
  card: string;
  text: string;
  secondaryText: string;
  accent: string;
  primary: string;
  buttonBackground: string;
  buttonText: string;
  inputBackground: string;
  inputText: string;
  headerBackground: string;
  tabBackground: string;
  gradient: [string, string];

  cardShadow: string;
  likeBoxBackground: string;
  textLight: string;
  textMuted: string;
  likeBox: string;
  title: string;
  price: string;
  favoritedText: string;
  favoriteButton: string;
  favoritedCardBackground: string;
  favoritedPrice: string;
  favoriteButtonDefault: string;
  removeButton: string;
  badgeBackground: string;
  badgeText: string;
  badgeBorder: string;
  subtext: string;
  error: string;
  success: string;
  input: string;
  border: string;
  // Rediseño dic 2026
  accentBright: string; // tildes, progreso e íconos: nunca con texto encima
  accentSoft: string;
  accentSoftText: string;
  ink: string; // barras y burbujas oscuras, siempre con texto blanco
  goodBackground: string;
  goodText: string;
  statusBarStyle: "light-content" | "dark-content";
}

export const darkTheme: Theme = {
  background: "#0E1117",
  card: "#151923",
  text: "#F9FAFB",
  secondaryText: "#A5B1C2",
  accent: "#F97316",
  primary: "#374151",
  buttonBackground: "#F97316",
  buttonText: "#111827",
  inputBackground: "#111827",
  inputText: "#F9FAFB",
  headerBackground: "#0E1117",
  tabBackground: "#151923",
  gradient: ["#050816", "#111827"],

  cardShadow: "#000000",
  likeBoxBackground: "#111827",
  textLight: "#E5E7EB",
  textMuted: "#9CA3AF",
  likeBox: "#1F2933",
  title: "#F9FAFB",
  price: "#4ADE80",
  favoritedText: "#F9FAFB",
  favoriteButton: "#F97316",
  favoritedCardBackground: "#1E293B",
  favoritedPrice: "#4ADE80",
  favoriteButtonDefault: "#4B5563",
  removeButton: "#EF4444",
  badgeBackground: "#1F2933",
  badgeText: "#F97316",
  badgeBorder: "#2B3341",
  subtext: "#9CA3AF",
  error: "#F87171",
  success: "#4ADE80",
  input: "#111827",
  border: "#1F2933",
  statusBarStyle: "light-content",

  accentBright: "#F97316",
  accentSoft: "#3A2114",
  accentSoftText: "#FDBA74",
  ink: "#2B3341",
  goodBackground: "#12351F",
  goodText: "#86EFAC",
};

export const lightTheme: Theme = {
  background: "#F3F4F6",
  card: "#FFFFFF",
  text: "#111827",
  secondaryText: "#5B6472",
  accent: "#EA580C",
  primary: "#111827",
  buttonBackground: "#EA580C",
  buttonText: "#FFFFFF",
  inputBackground: "#E5E7EB",
  inputText: "#111827",
  headerBackground: "#F3F4F6",
  tabBackground: "#FFFFFF",
  gradient: ["#F9FAFB", "#E5E7EB"],

  cardShadow: "#000000",
  likeBoxBackground: "#E5E7EB",
  textLight: "#5B6472",
  textMuted: "#5B6472",
  likeBox: "#D1D5DB",
  title: "#111827",
  price: "#16A34A",
  favoritedText: "#111827",
  favoriteButton: "#EA580C",
  favoritedCardBackground: "#FEF3C7",
  favoritedPrice: "#16A34A",
  favoriteButtonDefault: "#6B7280",
  removeButton: "#DC2626",
  badgeBackground: "#E5E7EB",
  badgeText: "#1F2933",
  badgeBorder: "#D1D5DB",
  subtext: "#5B6472",
  error: "#B91C1C",
  success: "#22C55E",
  input: "#FFFFFF",
  border: "#E5E7EB",
  statusBarStyle: "dark-content",

  accentBright: "#F97316",
  accentSoft: "#FFEDE0",
  accentSoftText: "#9A3412",
  ink: "#111827",
  goodBackground: "#DCFCE7",
  goodText: "#166534",
};

// Sombra única de las tarjetas (la misma de los reels).
export const cardElevation = {
  shadowColor: "#111827",
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.09,
  shadowRadius: 10,
  elevation: 3,
} as const;
