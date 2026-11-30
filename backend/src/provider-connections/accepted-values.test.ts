import { describe, expect, test } from "bun:test";
import {
  acceptedAuthMethods,
  acceptedProviderConnectionProviders,
} from "./accepted-values";

describe("accepted provider connection values", () => {
  test("lists all providers for an operator with an empty environment", () => {
    expect(acceptedProviderConnectionProviders({
      operator: true,
      account: null,
      env: {},
    })).toEqual(["openai", "anthropic", "openrouter", "cerebras", "daytona", "box"]);
  });

  test("hides operator-only providers from a non-operator", () => {
    expect(acceptedProviderConnectionProviders({
      operator: false,
      account: null,
      env: {},
    })).toEqual(["openai", "anthropic", "openrouter", "cerebras"]);
  });

  test("hides a restricted provider from an account not offered it", () => {
    expect(acceptedProviderConnectionProviders({
      operator: false,
      account: "bob@example.com",
      env: { PROVIDER_ACCOUNTS: "openrouter:alice@example.com" },
    })).toEqual(["openai", "anthropic", "cerebras"]);
  });

  test("includes a restricted provider for an account offered it", () => {
    expect(acceptedProviderConnectionProviders({
      operator: false,
      account: "alice@example.com",
      env: { PROVIDER_ACCOUNTS: "openrouter:alice@example.com" },
    })).toEqual(["openai", "anthropic", "openrouter", "cerebras"]);
  });

  test("lists provider-specific authentication methods", () => {
    expect(acceptedAuthMethods("openai")).toEqual(["chatgpt_oauth", "api_key"]);
    expect(acceptedAuthMethods("anthropic")).toEqual(["api_key"]);
  });
});
