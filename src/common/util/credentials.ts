/** 비밀번호 해시 비용. 계정을 만드는 모든 곳(가입, 관리자 발급, seed)이 같은 값을 쓴다. */
export const BCRYPT_ROUNDS = 10;

const PG_UNIQUE_VIOLATION = '23505';

/** Postgres unique 제약 위반 (동시 가입 등 경합으로 앞선 중복 검사를 통과한 경우). */
export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { driverError?: { code?: string } }).driverError?.code ===
      PG_UNIQUE_VIOLATION
  );
}

/** 이메일은 대소문자를 구분하지 않는다. 저장·비교 모두 이 형태로 맞춘다. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
