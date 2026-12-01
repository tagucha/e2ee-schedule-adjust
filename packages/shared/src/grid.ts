import type { FormDefinition, TimeRange } from "./plaintext";

export function slotCount(schedule: Pick<FormDefinition, "mode" | "dates" | "weekdays" | "times">): number {
  if (schedule.mode === "allday") return schedule.dates.length;
  const candidateCount = schedule.mode === "weekday" ? schedule.weekdays.length : schedule.dates.length;
  return candidateCount * schedule.times.length;
}

export function cellIndex(candidateIndex: number, timeIndex: number, timeCount: number): number {
  return candidateIndex * timeCount + timeIndex;
}

function timeKey(time: TimeRange): string {
  return `${time.startMinutes}:${time.endMinutes}`;
}

export function remapDisabledIndexes<T>(
  previousCandidates: T[],
  previousTimes: TimeRange[],
  previousDisabledIndexes: number[],
  candidates: T[],
  times: TimeRange[],
): number[] {
  const candidateKey = (candidate: T) => String(candidate);
  const disabledKeys = new Set(previousDisabledIndexes.map((index) => {
    const candidate = previousCandidates[Math.floor(index / previousTimes.length)];
    const time = previousTimes[index % previousTimes.length];
    return candidate !== undefined && time ? `${candidateKey(candidate)}:${timeKey(time)}` : "";
  }));
  const result: number[] = [];
  candidates.forEach((candidate, candidateIndex) => times.forEach((time, timeIndex) => {
    if (disabledKeys.has(`${candidateKey(candidate)}:${timeKey(time)}`)) result.push(cellIndex(candidateIndex, timeIndex, times.length));
  }));
  return result;
}
