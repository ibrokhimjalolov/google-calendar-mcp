export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";
export const CALENDAR_READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

export function scopesFor(readOnly: boolean): string[] {
  return [readOnly ? CALENDAR_READONLY_SCOPE : CALENDAR_SCOPE];
}
