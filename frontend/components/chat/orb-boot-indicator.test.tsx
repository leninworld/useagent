import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OrbBootIndicator } from "./orb-boot-indicator";

describe("OrbBootIndicator", () => {
  test("uses plain startup words before the first step", () => {
    const computer = renderToStaticMarkup(
      <OrbBootIndicator engine="daytona" status="running" />,
    );
    const engine = renderToStaticMarkup(
      <OrbBootIndicator engine="codex" status="running" />,
    );

    expect(computer).toContain("Starting a computer");
    expect(engine).toContain("Getting Codex ready");
    expect(computer).not.toContain("Provisioning sandbox");
    expect(engine).not.toContain("Booting Codex");
  });
});
