import { ApiError } from '@/api/client';

// Bridge data lands in 15-minute windows, and every estimate call writes a row
// on the bridge; refreshing more often just re-requests the same numbers.
export const TRUEUP_REFRESH_MS = 15 * 60 * 1000;

export interface ErrorInfo {
  type: 'no_schedule' | 'no_data' | 'generic';
  message: string;
}

export function getErrorMessage(err: unknown): ErrorInfo {
  if (err instanceof ApiError) {
    if (err.code === 'no_tou_schedule') {
      return {
        type: 'no_schedule',
        message: "Your rate plan isn't set up yet, so costs can't be estimated.",
      };
    }
    if (err.code === 'insufficient_data') {
      return { type: 'no_data', message: 'No energy data for the selected period' };
    }
  }
  // Raw detail is not for the user; callers log `err` with console.warn.
  return {
    type: 'generic',
    message: "Couldn't load the estimate. Check the bridge is running, then try again.",
  };
}
