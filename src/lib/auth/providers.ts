/** Other companies' accounts that can sign in to moviecal. */
export const SOCIAL_PROVIDERS = ['apple'] as const;

export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

export const PROVIDER_NAMES: Record<SocialProvider, string> = {
  apple: 'Apple',
};

export function isSocialProvider(value: unknown): value is SocialProvider {
  return SOCIAL_PROVIDERS.some((provider) => provider === value);
}
