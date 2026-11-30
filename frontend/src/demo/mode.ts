/** True only in the static demo build (`npm run build:demo` / `npm run dev:demo`). */
export const DEMO = import.meta.env.MODE === 'demo';

/** The single short recording every version plays in the demo. */
export const DEMO_AUDIO = `${import.meta.env.BASE_URL}demo/recitation.mp3`;

/** Demo uploads: version id -> blob URL of the file picked in this browser tab (played instead of the sample). */
export const demoAudio = new Map<number, string>();
