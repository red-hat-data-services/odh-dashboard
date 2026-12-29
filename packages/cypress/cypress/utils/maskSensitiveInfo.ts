/**
 * Masks sensitive information in command strings and error messages.
 * This function provides consistent masking across all test logs, command outputs,
 * and error messages to prevent credential leakage in CI logs.
 *
 * @param text - The text string to mask (commands, stderr, stdout, error messages)
 * @returns The masked text string with sensitive information replaced by ***
 */

const REDACTED = '***';

const AWS_ENV_ASSIGNMENT =
  /((?:--env=)?AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN))=('[^']*'|"[^"]*"|\S+)/gi;

const FROM_LITERAL_SECRET =
  /(--from-literal=[A-Za-z0-9_]*(?:KEY|SECRET|PASSWORD|TOKEN|PASSWD)[A-Za-z0-9_]*)=('[^']*'|"[^"]*"|\S+)/gi;

const AWS_ACCESS_KEY_ID_PATTERN = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const collectConfiguredSecrets = (): string[] => {
  const values: string[] = [];
  try {
    const aws = Cypress.env('AWS_PIPELINES') as
      | { AWS_ACCESS_KEY_ID?: string; AWS_SECRET_ACCESS_KEY?: string }
      | undefined;
    if (aws?.AWS_ACCESS_KEY_ID) {
      values.push(aws.AWS_ACCESS_KEY_ID);
    }
    if (aws?.AWS_SECRET_ACCESS_KEY) {
      values.push(aws.AWS_SECRET_ACCESS_KEY);
    }
  } catch {
    // Cypress.env may be unavailable outside the browser context.
  }
  return values.filter((value) => value.length > 0);
};

export function maskSensitiveInfo(text: string): string {
  let masked = text;

  // Mask usernames in oc login commands
  // Pattern: -u "username" or -u 'username' or -u username
  masked = masked.replace(/-u\s+(['"]?)([^\s'"]+)\1/g, '-u $1***$1');

  // Mask passwords in oc login commands
  // Pattern: -p "password" or -p 'password' or -p password
  masked = masked.replace(/-p\s+(['"]?)([^\s'"]+)\1/g, '-p $1***$1');

  // Mask ClusterRoleBinding names containing usernames
  masked = masked.replace(/cypress-test-[a-zA-Z0-9-]+(-cluster-admin)?/g, 'cypress-test-***$1');

  // Mask usernames in oc adm policy add-role-to-user commands
  masked = masked.replace(/(add-role-to-user\s+\w+\s+)[^\s]+(\s+-n)/g, '$1***$2');

  // Mask usernames in oc get user commands
  masked = masked.replace(/(oc get user\s+)[^\s]+(\s+-o)/g, '$1***$2');

  // Mask project names containing test identifiers
  masked = masked.replace(/cypress-[a-z-]+-(?:test-)?project-\d+/g, 'cypress-test-***');

  // Mask usernames in OpenShift server error messages
  // Pattern: User "username" or User 'username'
  masked = masked.replace(/User\s+(['"])([^'"]+)\1/g, 'User $1***$1');

  // Mask AWS credential patterns and configured secret values
  masked = masked.replace(AWS_ACCESS_KEY_ID_PATTERN, REDACTED);
  masked = masked.replace(AWS_ENV_ASSIGNMENT, `$1=${REDACTED}`);
  masked = masked.replace(FROM_LITERAL_SECRET, `$1=${REDACTED}`);
  for (const secret of collectConfiguredSecrets()) {
    masked = masked.replace(new RegExp(escapeRegExp(secret), 'g'), REDACTED);
  }

  return masked;
}
