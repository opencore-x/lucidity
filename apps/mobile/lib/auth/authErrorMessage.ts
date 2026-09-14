type AuthAction = 'sign-in' | 'sign-up' | 'reset-password' | 'send-code' | 'verify-code';

const FALLBACKS: Record<AuthAction, string> = {
  'sign-in': 'Could not sign in. Please try again or use another sign-in option.',
  'sign-up': 'Could not create your account. Please try again.',
  'reset-password': 'Could not reset your password. Please try again.',
  'send-code': 'Could not send the code. Please try again.',
  'verify-code': 'Could not verify the code. Please try again.',
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Translate known Clerk codes into app copy. Exception messages/longMessages can contain
 * native stacks, request details, or user input, so none of those strings reach the UI.
 * Codes: https://clerk.com/docs/guides/development/errors/frontend-api
 */
export function authErrorMessage(error: unknown, action: AuthAction): string {
  const details = record(error);
  const errors = Array.isArray(details.errors) ? details.errors.map(record) : [];
  for (const item of [...errors, details]) {
    switch (item.code) {
      case 'form_password_incorrect':
      case 'form_password_or_identifier_incorrect':
      case 'form_password_validation_failed':
        return 'Check your email and password, or use another sign-in option.';
      case 'form_identifier_not_found':
        return action === 'send-code'
          ? 'Check your email address, or try another sign-in option.'
          : 'Check your email and password, or use another sign-in option.';
      case 'form_identifier_exists':
        return 'An account already uses this email. Try signing in instead.';
      case 'form_code_incorrect':
        return 'That code is incorrect. Check it and try again.';
      case 'verification_expired':
        return 'This verification has expired. Start again to get a new code.';
      case 'verification_failed':
        return 'This verification can no longer be used. Start again to get a new code.';
      case 'form_password_length_too_short':
        return 'Choose a longer password and try again.';
      case 'form_password_not_strong_enough':
        return 'Choose a stronger password with a mix of letters, numbers, and symbols.';
      case 'form_password_size_in_bytes_exceeded':
        return 'That password is too long. Choose a shorter one.';
      case 'form_password_matches_identifier':
        return 'Choose a password different from your email or username.';
      case 'form_password_pwned':
        return action === 'sign-in'
          ? 'Reset your password using “Forgot your password?” to continue.'
          : 'This password cannot be used. Please choose a different one.';
      case 'password_reset_required':
      case 'password_too_long_needs_reset':
        return 'Reset your password using “Forgot your password?” to continue.';
      case 'too_many_requests':
      case 'too_many_verifications':
        return 'Too many attempts. Wait a few minutes before trying again.';
      case 'form_param_format_invalid': {
        const meta = record(item.meta);
        if (
          ['email_address', 'emailAddress', 'identifier'].includes(
            String(meta.paramName ?? meta.name)
          )
        ) {
          return 'Enter a valid email address.';
        }
        break;
      }
      case 'form_param_nil':
      case 'form_param_missing':
        return 'Fill in all the fields to continue.';
      case 'sign_in_session_expired':
      case 'sign_up_session_expired':
        return 'This sign-in has expired. Go back and start again.';
    }
  }
  if (details.status === 429) {
    return 'Too many attempts. Wait a few minutes before trying again.';
  }
  // Inspect transport errors only to classify them; never return their original text.
  const message = typeof details.message === 'string' ? details.message : '';
  const code = typeof details.code === 'string' ? details.code : '';
  if (/network|fetch failed|failed to fetch|offline/i.test(`${code} ${message}`)) {
    return 'Could not connect. Check your internet connection and try again.';
  }
  return FALLBACKS[action];
}
