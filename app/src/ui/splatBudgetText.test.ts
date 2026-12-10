import { describe, expect, test } from "vitest";
import { DEFAULT_SPLAT_SETTINGS, type SplatSettings } from "../layers/splat";
import { splatBudgetText, splatScaleShown } from "./splatBudgetText";

const settings = (s: Partial<SplatSettings> = {}): SplatSettings => ({ ...DEFAULT_SPLAT_SETTINGS, ...s });
const desktop = { platformBudget: 2_500_000, platformScale: 2 };
const mobile = { platformBudget: 1_500_000, platformScale: 1 };
const unknown = { platformBudget: null, platformScale: null };

describe("splatBudgetText", () => {
  test("the platform's budget and scale: 5 M on desktop, Spark's own on mobile", () => {
    expect(splatBudgetText(settings(), desktop)).toBe("2.5 M × 2.00 = 5 M");
    expect(splatBudgetText(settings(), mobile)).toBe("1.5 M × 1.00 = 1.5 M");
  });

  test("before Spark has loaded, both are auto; a number set is shown as set", () => {
    expect(splatBudgetText(settings(), null)).toBe("auto × auto");
    expect(splatBudgetText(settings(), unknown)).toBe("auto × auto");
    expect(splatBudgetText(settings({ lodSplatScale: 1.5 }), null)).toBe("auto × 1.50");
    expect(splatBudgetText(settings({ lodSplatCount: 750_000 }), null)).toBe("750 k × auto");
  });

  test("a set count and scale hold on any platform", () => {
    expect(splatBudgetText(settings({ lodSplatCount: 1_000_000, lodSplatScale: 0.5 }), desktop)).toBe(
      "1 M × 0.50 = 500 k",
    );
    expect(splatBudgetText(settings({ lodSplatScale: 1.5 }), mobile)).toBe("1.5 M × 1.50 = 2.25 M");
  });
});

describe("splatScaleShown", () => {
  test("the setting, else the platform's scale, else 1 before Spark has loaded", () => {
    expect(splatScaleShown(settings({ lodSplatScale: 0.75 }), desktop)).toBe(0.75);
    expect(splatScaleShown(settings(), desktop)).toBe(2);
    expect(splatScaleShown(settings(), mobile)).toBe(1);
    expect(splatScaleShown(settings(), null)).toBe(1);
    expect(splatScaleShown(settings(), unknown)).toBe(1);
  });
});
