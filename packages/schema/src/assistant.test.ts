import { describe, expect, it } from "vitest";
import {
  AssistantProfile,
  AssistantProfilePut,
  GeneratedProfile,
  PROFILE_MAX_CHARS,
} from "./assistant";

const empty = {
  accounts: [],
  loans: [],
  fund: null,
  pias: null,
  home: null,
  paydayDay: null,
  billsCount: 0,
  dataFrom: null,
  lastMovementOn: null,
};

describe("AssistantProfilePut", () => {
  it("2.000 caracteres valen", () => {
    expect(AssistantProfilePut.safeParse({ written: "a".repeat(PROFILE_MAX_CHARS) }).success).toBe(
      true,
    );
  });

  it("2.001 no valen y la frase es la de la spec", () => {
    const r = AssistantProfilePut.safeParse({ written: "a".repeat(PROFILE_MAX_CHARS + 1) });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("Como mucho 2.000 caracteres.");
  });

  it("vacío vale y no admite campos de más", () => {
    expect(AssistantProfilePut.safeParse({ written: "" }).success).toBe(true);
    expect(AssistantProfilePut.safeParse({ written: "", extra: 1 }).success).toBe(false);
  });
});

describe("formas del perfil", () => {
  it("la parte generada vacía y el perfil sin parte escrita validan", () => {
    expect(GeneratedProfile.safeParse(empty).success).toBe(true);
    expect(
      AssistantProfile.safeParse({ written: null, updatedAt: null, generated: empty, text: "x" })
        .success,
    ).toBe(true);
  });

  it("un préstamo con cuota fuera de rango no vale", () => {
    const bad = {
      ...empty,
      loans: [
        {
          name: "a",
          closed: false,
          monthsLeft: 1,
          sharePct: 0,
          securesHome: false,
          rateChanges: 0,
        },
      ],
    };
    expect(GeneratedProfile.safeParse(bad).success).toBe(false);
  });
});
