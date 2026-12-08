import { SeverityNumber } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import { resolveConsoleLogLevel } from "./console-log-severity";

const ERROR = { severityNumber: SeverityNumber.ERROR, severityText: "ERROR" };
const INFO = { severityNumber: SeverityNumber.INFO, severityText: "INFO" };

describe("resolveConsoleLogLevel", () => {
  it("keeps Node's ExperimentalWarning out of PostHog", () => {
    const line =
      "(node:4) ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time";
    expect(resolveConsoleLogLevel(ERROR, [line])).toBeNull();
  });

  it("keeps an ExperimentalWarning object out of PostHog", () => {
    const warning = Object.assign(new Error("vm.USE_MAIN_CONTEXT_DEFAULT_LOADER"), {
      name: "ExperimentalWarning",
    });
    expect(resolveConsoleLogLevel(ERROR, [warning])).toBeNull();
  });

  it("forwards any other Node process warning as WARN, not ERROR", () => {
    const line = "(node:12) DeprecationWarning: Buffer() is deprecated";
    expect(resolveConsoleLogLevel(ERROR, [line])).toEqual({
      severityNumber: SeverityNumber.WARN,
      severityText: "WARN",
    });
  });

  it("leaves a real console.error at ERROR", () => {
    expect(resolveConsoleLogLevel(ERROR, ['{"tag":"flock.model.failed"}'])).toEqual(ERROR);
    expect(resolveConsoleLogLevel(ERROR, [new TypeError("boom")])).toEqual(ERROR);
  });

  it("does not raise a lower level to WARN", () => {
    expect(resolveConsoleLogLevel(INFO, ["(node:7) DeprecationWarning: x"])).toEqual(INFO);
  });

  it("only matches the warning prefix at the start of the line", () => {
    const line = "flock failed: (node:1) ExperimentalWarning quoted in a message";
    expect(resolveConsoleLogLevel(ERROR, [line])).toEqual(ERROR);
  });
});
