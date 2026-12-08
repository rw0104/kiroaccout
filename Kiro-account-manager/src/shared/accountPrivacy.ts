export type AccountPrivacyField = 'email' | 'nickname' | 'notes' | 'group' | 'tags' | 'userId' | 'sourceAccountNames' | 'apiKey'
export type AccountPrivacyPreferences = Partial<Record<AccountPrivacyField, boolean>>
export const DEFAULT_ACCOUNT_PRIVACY: Readonly<AccountPrivacyPreferences> = Object.freeze({
  email: true, nickname: true, notes: true, group: true, tags: true, userId: true, sourceAccountNames: true, apiKey: true
})
export function normalizeAccountPrivacy(value: unknown): AccountPrivacyPreferences {
  const result = { ...DEFAULT_ACCOUNT_PRIVACY }
  if (value && typeof value === 'object') {
    for (const field of Object.keys(DEFAULT_ACCOUNT_PRIVACY) as AccountPrivacyField[]) {
      const selected = (value as Record<string, unknown>)[field]
      if (typeof selected === 'boolean') result[field] = selected
    }
  }
  result.email = true
  result.apiKey = true
  return result
}
// Stable display pseudonyms, not encryption. Two independent 32-bit accumulators
// prevent the simple anagram collisions of the former character-sum masking.
function fingerprint(value: string): string {
  let a = 2166136261, b = 0x9e3779b9
  for (const character of value) {
    const code = character.codePointAt(0)!
    a = Math.imul(a ^ code, 16777619)
    b = Math.imul(b ^ code, 2246822519)
  }
  return `${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`.slice(0, 12)
}
export function maskAccountField(field: AccountPrivacyField, value: string | undefined, enabled: boolean, preferences: AccountPrivacyPreferences = DEFAULT_ACCOUNT_PRIVACY): string {
  if (!value) return ''
  if (!enabled || field !== 'email' && field !== 'apiKey' && preferences[field] === false) return value
  const hash = fingerprint(field === 'email' ? value.trim().toLowerCase() : value)
  return field === 'email' ? `user-${hash}@***` : `${field}-${hash}`
}

/** Unified privacy-aware display label: nickname -> email -> userId -> unknownLabel. */
export function formatAccountDisplayLabel(
  account: { nickname?: string; email?: string; userId?: string },
  enabled: boolean,
  preferences: AccountPrivacyPreferences = DEFAULT_ACCOUNT_PRIVACY,
  unknownLabel = 'Unknown'
): string {
  const nickname = account.nickname?.trim()
  if (nickname) return maskAccountField('nickname', nickname, enabled, preferences)
  const email = account.email?.trim()
  if (email) return maskAccountField('email', email, enabled, preferences)
  const userId = account.userId?.trim()
  if (userId) return maskAccountField('userId', userId, enabled, preferences)
  return unknownLabel
}
