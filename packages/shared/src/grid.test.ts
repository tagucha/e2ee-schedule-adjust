import { describe, expect, it } from "vitest";
import { cellIndex, remapDisabledIndexes, slotCount } from "./grid";

const times = [
  { startMinutes: 540, endMinutes: 580 },
  { startMinutes: 660, endMinutes: 720 },
];

describe("無効マスの候補変更時の引き継ぎ", () => {
  it("曜日の順序変更・追加後も曜日と時間帯の組み合わせを維持する", () => {
    const previousCandidates = [5, 0];
    const previousDisabled = [0, 3];
    const nextCandidates = [0, 3, 5];

    expect(remapDisabledIndexes(previousCandidates, times, previousDisabled, nextCandidates, times)).toEqual([1, 4]);
  });

  it("時間帯の追加後も既存の日付と時間帯の組み合わせを維持する", () => {
    const previousDates = ["2026-08-10", "2026-08-12"];
    const previousTimes = [times[0], times[1]];
    const nextTimes = [times[0], { startMinutes: 600, endMinutes: 640 }, times[1]];

    expect(remapDisabledIndexes(previousDates, previousTimes, [1, 2], previousDates, nextTimes)).toEqual([2, 3]);
  });

  it("セル番号は候補位置と時間帯位置から計算する", () => {
    expect(cellIndex(0, 0, 2)).toBe(0);
    expect(cellIndex(2, 1, 3)).toBe(7);
  });

  it("終日モードは時間帯なしで日付数をスロット数として扱う", () => {
    expect(slotCount({ mode: "allday", dates: ["2026-08-10", "2026-08-12"], weekdays: [], times: [] })).toBe(2);
    expect(slotCount({ mode: "date", dates: ["2026-08-10", "2026-08-12"], weekdays: [], times })).toBe(4);
    expect(slotCount({ mode: "weekday", dates: [], weekdays: [0, 3, 5], times })).toBe(6);
  });
});
