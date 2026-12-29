export const formatDate = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });

export const formatShortDate = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, { day: "2-digit", month: "2-digit" });

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const formatNumber = (value: number) => number.format(value);

export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${formatNumber(seconds)} s`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, "0")} s`;
}

export function formatClockShort(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const TIME_CLASSES: Record<string, string> = {
  rapid: "Rapid", blitz: "Blitz", bullet: "Bullet", daily: "Daily", classical: "Classical", other: "Other",
};
export const formatTimeClass = (value: string) => TIME_CLASSES[value] ?? value;

/** Name of the site a game address belongs to. */
export const siteOf = (url: string) => (url.startsWith("https://lichess.org/") ? "Lichess" : "Chess.com");

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
