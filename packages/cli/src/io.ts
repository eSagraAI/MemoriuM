import fs from 'node:fs';

export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin(): string;
  cwd: string;
  env: Record<string, string | undefined>;
}

export function createProcessIO(): CliIO {
  return {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    readStdin: () => fs.readFileSync(0, 'utf8'),
    cwd: process.cwd(),
    env: process.env,
  };
}
