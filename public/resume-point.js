// Where Resume starts: a little before the saved second, so the line someone was in the middle of isn't cut off and
// the scene picks up again (a reload in the player already went 2 s back). A longer break gets a little more.
export const RESUME_BACK_S = 2;
export const RESUME_BACK_LONG_S = 5;
export const LONG_BREAK_MS = 30 * 60_000;

export function resumePoint(saved, now = Date.now()) {
  const time = Number(saved?.time);
  if (!(time > 0)) return 0;
  const at = Number(saved?.at);
  const back = Number.isFinite(at) && at > 0 && now - at >= LONG_BREAK_MS ? RESUME_BACK_LONG_S : RESUME_BACK_S;
  return Math.max(0, time - back);
}
