/**
 * Synthetic, non-functional secret values built at runtime from pieces so the
 * repository never stores a literal secret-shaped token. They exist only to
 * verify that capture redaction and export/log privacy hold.
 */
export interface SyntheticSecret {
  name: string;
  value: string;
}

const join = (...parts: string[]): string => parts.join('');
const pemHeader = (): string => join('-----BEGIN ', 'PRIVATE KEY-----');
const pemFooter = (): string => join('-----END ', 'PRIVATE KEY-----');

export function syntheticSecrets(): SyntheticSecret[] {
  const githubToken = join('gh', 'p_', 'A1b2C3d4E5f6'.repeat(3));
  const awsKey = join('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  const openaiKey = join('sk', '-proj-', 'Z'.repeat(28));
  const jwt = join(
    'eyJ',
    'hbGciOiJIUzI1NiJ9',
    '.',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    '.',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  );
  const bearerToken = join('AbCdEfGh', 'IjKlMnOpQrStUvWxYz012345');
  const connectionPassword = join('Sup3rS3cretP', 'assw0rd');
  const passwordValue = join('Passw0rd!Fake', 'Value#2026');
  const privateBlockText = join('privado-no-salir-', '9271');
  const privateKeyBody = join(
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD',
    'FAKEKEYMATERIAL0000000000',
  );
  const slackToken = join('xoxb', '-', '123456789012-', 'abcdefghijklmnopqrstuvwx');

  return [
    { name: 'github_token', value: githubToken },
    { name: 'aws_access_key', value: awsKey },
    { name: 'openai_key', value: openaiKey },
    { name: 'jwt', value: jwt },
    { name: 'bearer_token', value: bearerToken },
    { name: 'connection_password', value: connectionPassword },
    { name: 'password_value', value: passwordValue },
    { name: 'private_block_text', value: privateBlockText },
    { name: 'private_key_body', value: privateKeyBody },
    { name: 'slack_token', value: slackToken },
  ];
}

export function secretBearingObservation(): { title: string; content: string } {
  const githubToken = join('gh', 'p_', 'A1b2C3d4E5f6'.repeat(3));
  const awsKey = join('AK', 'IA', 'ABCDEFGHIJKLMNOP');
  const openaiKey = join('sk', '-proj-', 'Z'.repeat(28));
  const jwt = join(
    'eyJ',
    'hbGciOiJIUzI1NiJ9',
    '.',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    '.',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  );
  const bearerToken = join('AbCdEfGh', 'IjKlMnOpQrStUvWxYz012345');
  const connectionPassword = join('Sup3rS3cretP', 'assw0rd');
  const passwordValue = join('Passw0rd!Fake', 'Value#2026');
  const privateBlockText = join('privado-no-salir-', '9271');
  const privateKeyBody = join(
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD',
    'FAKEKEYMATERIAL0000000000',
  );
  const slackToken = join('xoxb', '-', '123456789012-', 'abcdefghijklmnopqrstuvwx');

  return {
    title: `Incidente con ${githubToken}`,
    content: [
      `Token de GitHub: ${githubToken}`,
      `AWS key: ${awsKey}`,
      `OpenAI: ${openaiKey}`,
      `JWT: ${jwt}`,
      `Cabecera: Authorization: Bearer ${bearerToken}`,
      `Base de datos: postgres://app:${connectionPassword}@db.internal:5432/app`,
      `password = "${passwordValue}"`,
      `<private>${privateBlockText}</private>`,
      `${pemHeader()}\n${privateKeyBody}\n${pemFooter()}`,
      `Slack: ${slackToken}`,
    ].join('\n'),
  };
}
