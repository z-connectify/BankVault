export interface FirebaseClientConfigShape {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  oAuthClientId?: string;
  [key: string]: unknown;
}

const FORBIDDEN_PRIVATE_KEYS = [
  'clientSecret',
  'client_secret',
  'privateKey',
  'private_key',
  'refreshToken',
  'refresh_token',
  'accessToken',
  'access_token',
] as const;

export function validateFirebaseClientConfig(config: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    return { valid: false, errors: ['Firebase client configuration is missing or malformed.'] };
  }

  const obj = config as FirebaseClientConfigShape;

  for (const forbidden of FORBIDDEN_PRIVATE_KEYS) {
    if (forbidden in obj && obj[forbidden]) {
      errors.push(`Client configuration must not contain private credential field "${forbidden}".`);
    }
  }

  const requiredFields: Array<keyof FirebaseClientConfigShape> = [
    'projectId',
    'appId',
    'apiKey',
    'authDomain',
    'oAuthClientId',
  ];

  for (const field of requiredFields) {
    const val = typeof obj[field] === 'string' ? obj[field].trim() : '';
    if (!val || /^MY_/i.test(val) || /PLACEHOLDER/i.test(val)) {
      errors.push(`Missing or placeholder Firebase client config field: ${String(field)}.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
