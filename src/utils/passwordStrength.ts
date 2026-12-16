export interface PassphraseStrengthAssessment {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too Short' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  meetsMinimum: boolean;
  meetsRecommended: boolean;
  length: number;
  guidance: string;
}

const WEAK_PATTERN_RE =
  /^(.)\1+$|^(012345|123456|abcdef|qwerty|password|passphrase|letmein|admin123|banking)/i;

/**
 * Evaluates passphrase strength strictly locally in memory.
 * Permits long passphrases without requiring arbitrary symbol mixes.
 */
export function evaluatePassphraseStrength(
  candidate: string
): PassphraseStrengthAssessment {
  const length = candidate.length;

  if (length === 0) {
    return {
      score: 0,
      label: 'Too Short',
      meetsMinimum: false,
      meetsRecommended: false,
      length: 0,
      guidance: 'Enter at least 14 characters (16+ character unique passphrase recommended).',
    };
  }

  if (candidate.trim().length === 0) {
    return {
      score: 0,
      label: 'Weak',
      meetsMinimum: false,
      meetsRecommended: false,
      length,
      guidance: 'Master password cannot consist only of whitespace.',
    };
  }

  const uniqueChars = new Set(candidate).size;
  const wordCount = candidate.trim().split(/\s+/).filter(Boolean).length;
  const hasLower = /[a-z]/.test(candidate);
  const hasUpper = /[A-Z]/.test(candidate);
  const hasDigit = /\d/.test(candidate);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(candidate);
  const varietyClasses = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

  if (length < 14) {
    return {
      score: 1,
      label: 'Too Short',
      meetsMinimum: false,
      meetsRecommended: false,
      length,
      guidance: `Add ${14 - length} more character${14 - length === 1 ? '' : 's'} (minimum 14; 16+ recommended to resist offline guessing).`,
    };
  }

  if (uniqueChars < 5 || WEAK_PATTERN_RE.test(candidate)) {
    return {
      score: 1,
      label: 'Weak',
      meetsMinimum: true,
      meetsRecommended: length >= 16,
      length,
      guidance: 'Avoid repeated characters or common predictable phrases.',
    };
  }

  if (length >= 20 || (length >= 16 && (wordCount >= 4 || varietyClasses >= 3))) {
    return {
      score: 4,
      label: 'Very Strong',
      meetsMinimum: true,
      meetsRecommended: true,
      length,
      guidance: 'Strong passphrase length helps resist offline PBKDF2 guessing.',
    };
  }

  if (length >= 16 || varietyClasses >= 3 || wordCount >= 3) {
    return {
      score: 3,
      label: 'Strong',
      meetsMinimum: true,
      meetsRecommended: length >= 16,
      length,
      guidance:
        length >= 16
          ? 'Meets recommended 16+ character passphrase guidance.'
          : 'Meets 14-character minimum; 16+ characters recommended.',
    };
  }

  return {
    score: 2,
    label: 'Fair',
    meetsMinimum: true,
    meetsRecommended: false,
    length,
    guidance: 'Consider extending to a 16+ character unique passphrase.',
  };
}
