export function passwordPolicyError(password: string): string | null {
  if (password.length < 8 || password.length > 1024) {
    return "Password must be between 8 and 1024 characters.";
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[!@#$%^&*]/.test(password)) {
    return "Password must include uppercase, lowercase, numeric, and special characters.";
  }
  return null;
}
