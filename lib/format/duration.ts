// Duration formatting (05-components §11.7: components call
// formatDuration from lib/format, never format time themselves).
// Minutes -> "45 min" / "1 h" / "1 h 30 min".

export function formatDuration(minutes: number): string {
  if (minutes < 0) {
    return `-${formatDuration(-minutes)}`;
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`;
}
