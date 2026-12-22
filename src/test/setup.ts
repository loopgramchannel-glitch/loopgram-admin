import "@testing-library/jest-dom/vitest";

// Tests must never reach the live site: drop every real service key before any test file loads.
// Why: a test once published an empty video list to the live media address.
const LIVE_KEY =
  /^(R2_|CLOUDFLARE_|CF_|FIREBASE_|UPSTASH_|OWNER_UID$|YOUTUBE_API_KEY$|GOOGLE_API_KEY$|PIXABAY_API_KEY$|COBALT_API_URL$)/;
for (const name of Object.keys(process.env)) if (LIVE_KEY.test(name)) delete process.env[name];

if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}
