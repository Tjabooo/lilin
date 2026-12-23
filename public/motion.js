// How a scroll the app makes itself should move: gliding, or straight there for people who asked for less motion.
export const scrollMode = () => (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
