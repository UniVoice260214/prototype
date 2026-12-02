import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 강의자료(슬라이드) 번역.
 *  - material_pages: 미리보기 PDF 페이지별 글자 블록과 위치 (자료당 한 번 추출)
 *  - material_translations: 페이지 × 언어별 번역문 (블록 순서와 1:1)
 * 자료가 삭제되면 함께 지운다.
 */
export class AddMaterialTranslations1716520000000 implements MigrationInterface {
  name = 'AddMaterialTranslations1716520000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "material_pages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "materialId" uuid NOT NULL,
        "page" integer NOT NULL,
        "width" real NOT NULL,
        "height" real NOT NULL,
        "blocks" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_material_pages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_material_pages_material" FOREIGN KEY ("materialId")
          REFERENCES "materials"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_material_pages_material_page" ON "material_pages" ("materialId", "page")`,
    );
    await queryRunner.query(`
      CREATE TABLE "material_translations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "materialId" uuid NOT NULL,
        "page" integer NOT NULL,
        "locale" varchar(16) NOT NULL,
        "texts" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "model" varchar(100) NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_material_translations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_material_translations_material" FOREIGN KEY ("materialId")
          REFERENCES "materials"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_material_translations_material_page_locale" ON "material_translations" ("materialId", "page", "locale")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "material_translations"`);
    await queryRunner.query(`DROP TABLE "material_pages"`);
  }
}
