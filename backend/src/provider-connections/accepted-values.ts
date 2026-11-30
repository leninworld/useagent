import {
  COMPUTER_PROVIDER_CONNECTION_PROVIDERS,
  PROVIDER_CONNECTION_AUTH_METHODS,
  PROVIDER_CONNECTION_PROVIDERS,
  type ProviderConnectionAuthMethod,
  type ProviderConnectionProvider,
} from "@useagent/agent-client/provider-connections";
import { providerOfferedTo } from "../provider-gateway/provider-accounts";

const computerProviders: readonly string[] = COMPUTER_PROVIDER_CONNECTION_PROVIDERS;

/** Lists what GET / would show this caller (operator-only computer providers, PROVIDER_ACCOUNTS). */
export function acceptedProviderConnectionProviders(input: {
  operator: boolean;
  account: string | null | undefined;
  env?: Record<string, string | undefined>;
}): ProviderConnectionProvider[] {
  return PROVIDER_CONNECTION_PROVIDERS.filter(
    (provider) =>
      (input.operator || !computerProviders.includes(provider)) &&
      providerOfferedTo(provider, input.account, input.env),
  );
}

/** Only OpenAI has the ChatGPT sign-in. */
export function acceptedAuthMethods(
  provider: ProviderConnectionProvider,
): ProviderConnectionAuthMethod[] {
  return PROVIDER_CONNECTION_AUTH_METHODS.filter(
    (method) => provider === "openai" || method === "api_key",
  );
}
