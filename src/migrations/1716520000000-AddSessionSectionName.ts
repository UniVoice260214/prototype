import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSessionSectionName1716520000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "sessions" ADD "sectionName" varchar(60)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sessions" DROP COLUMN "sectionName"');
  }
}
