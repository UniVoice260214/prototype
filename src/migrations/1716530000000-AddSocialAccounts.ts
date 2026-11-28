import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 소셜 계정 연동(Google, Naver).
 *
 * - 소셜로만 가입한 학생은 비밀번호가 없으므로 users/students 의 passwordHash 를
 *   nullable 로 바꾼다. 비밀번호가 없는 계정은 이메일 로그인이 항상 실패한다.
 * - social_accounts 한 행은 User(admin/professor) 또는 Student 중 정확히 하나에 속한다.
 * - 같은 제공자 계정(provider, providerUserId)은 한 UniVoice 계정에만 연결되고,
 *   한 UniVoice 계정은 제공자마다 하나만 연결할 수 있다.
 *
 * - 이메일은 대소문자 구분 없이 하나의 계정만 갖도록 기존 값을 소문자로 맞추고
 *   LOWER(email) unique 인덱스를 만든다 (로그인 조회도 이 인덱스를 탄다).
 *   대소문자만 다른 중복이 이미 있으면 어느 쪽을 남길지 사람이 정해야 하므로 중단한다.
 *
 * 타임스탬프 1716520000000 은 분반(section) 마이그레이션이 쓰고 있어 건너뛴다.
 */
export class AddSocialAccounts1716530000000 implements MigrationInterface {
  name = 'AddSocialAccounts1716530000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['users', 'students']) {
      const duplicates = (await queryRunner.query(
        `SELECT LOWER("email") AS email, COUNT(*)::int AS count
           FROM "${table}" GROUP BY LOWER("email") HAVING COUNT(*) > 1`,
      )) as { email: string; count: number }[];
      if (duplicates.length > 0) {
        throw new Error(
          `${table}: ${duplicates.length} email(s) differ only by letter case ` +
            `(e.g. ${duplicates[0].email}). Merge or rename them, then rerun the migration.`,
        );
      }
      await queryRunner.query(
        `UPDATE "${table}" SET "email" = LOWER("email") WHERE "email" <> LOWER("email")`,
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_${table}_email_lower" ON "${table}" (LOWER("email"))`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "passwordHash" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "students" ALTER COLUMN "passwordHash" DROP NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "social_accounts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "provider" varchar(16) NOT NULL,
        "providerUserId" varchar(255) NOT NULL,
        "email" varchar(255),
        "userId" uuid,
        "studentId" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_social_accounts" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_social_accounts_provider_user" UNIQUE ("provider", "providerUserId"),
        CONSTRAINT "CHK_social_accounts_provider" CHECK ("provider" IN ('google', 'naver')),
        CONSTRAINT "CHK_social_accounts_owner" CHECK (num_nonnulls("userId", "studentId") = 1),
        CONSTRAINT "FK_social_accounts_user" FOREIGN KEY ("userId")
          REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_social_accounts_student" FOREIGN KEY ("studentId")
          REFERENCES "students"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_social_accounts_user_provider"
        ON "social_accounts" ("userId", "provider") WHERE "userId" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_social_accounts_student_provider"
        ON "social_accounts" ("studentId", "provider") WHERE "studentId" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "social_accounts"`);
    // 소문자로 바꾼 이메일은 되돌리지 않는다 (원래 표기를 저장해 두지 않음).
    await queryRunner.query(`DROP INDEX "UQ_students_email_lower"`);
    await queryRunner.query(`DROP INDEX "UQ_users_email_lower"`);
    // 소셜 전용 계정(비밀번호 없음)이 남아 있으면 NOT NULL 복구가 실패한다.
    // 그런 계정은 먼저 비밀번호를 설정하거나 삭제해야 되돌릴 수 있다.
    await queryRunner.query(
      `ALTER TABLE "students" ALTER COLUMN "passwordHash" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ALTER COLUMN "passwordHash" SET NOT NULL`,
    );
  }
}
