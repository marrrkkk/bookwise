import { getServerEnv } from '@/lib/config/env';

export function EnvImportFixture() {
  const env = getServerEnv();
  return <p>{env.DATABASE_URL}</p>;
}
